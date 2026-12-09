use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tokio::io::{AsyncRead, AsyncWrite};

pub trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

#[cfg(unix)]
mod implementation {
    use super::*;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    use tokio::net::UnixListener;

    pub struct Listener {
        listener: UnixListener,
        path: PathBuf,
        owner: u32,
    }

    impl Listener {
        pub fn bind(directory: &Path) -> io::Result<Self> {
            let info = fs::symlink_metadata(directory)?;
            // The effective UID is stable for this process. Check the owner
            // before removing an old socket left behind by an unclean exit.
            let owner = unsafe { libc::geteuid() };
            if info.uid() != owner || info.mode() & 0o077 != 0 {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "The data directory must be owner-private.",
                ));
            }
            let path = directory.join("daemon-v1.sock");
            match fs::symlink_metadata(&path) {
                Ok(info) => {
                    use std::os::unix::fs::FileTypeExt;
                    if !info.file_type().is_socket() || info.uid() != owner {
                        return Err(io::Error::new(
                            io::ErrorKind::AlreadyExists,
                            "The daemon socket path is occupied.",
                        ));
                    }
                    fs::remove_file(&path)?;
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(err) => return Err(err),
            }
            let listener = UnixListener::bind(&path)?;
            let bound = Self {
                listener,
                path,
                owner,
            };
            fs::set_permissions(&bound.path, fs::Permissions::from_mode(0o600))?;
            Ok(bound)
        }

        pub async fn accept(&mut self) -> io::Result<Box<dyn Stream>> {
            let (stream, _) = self.listener.accept().await?;
            // A client can disconnect before macOS finishes getpeereid.
            // Reject that connection without treating it as a listener error.
            if !stream
                .peer_cred()
                .is_ok_and(|peer| peer.uid() == self.owner)
            {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Could not verify the IPC peer owner.",
                ));
            }
            Ok(Box::new(stream))
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(windows)]
mod implementation {
    use super::*;
    use std::{ffi::c_void, mem, ptr, slice};
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use uuid::Uuid;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE, LocalFree},
        Security::{
            Authorization::{
                ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            },
            GetTokenInformation, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser,
        },
        System::Threading::{GetCurrentProcess, OpenProcessToken},
    };

    struct Token(HANDLE);
    impl Drop for Token {
        fn drop(&mut self) {
            // The token handle came from OpenProcessToken and this guard owns it.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    struct LocalAllocation(*mut c_void);
    impl Drop for LocalAllocation {
        fn drop(&mut self) {
            // Conversion APIs return allocations owned by LocalFree.
            unsafe {
                LocalFree(self.0);
            }
        }
    }

    fn owner_security() -> io::Result<LocalAllocation> {
        // TokenUser is a variable-length and pointer-aligned buffer. Keep it
        // alive through SID conversion and release the conversion allocations.
        unsafe {
            let mut handle = ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle) == 0 {
                return Err(io::Error::last_os_error());
            }
            let token = Token(handle);
            let mut size = 0;
            GetTokenInformation(token.0, TokenUser, ptr::null_mut(), 0, &mut size);
            if size == 0 {
                return Err(io::Error::last_os_error());
            }
            let mut buffer = vec![0_usize; (size as usize).div_ceil(mem::size_of::<usize>())];
            if GetTokenInformation(
                token.0,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                size,
                &mut size,
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
            let mut text = ptr::null_mut();
            if ConvertSidToStringSidW(user.User.Sid, &mut text) == 0 {
                return Err(io::Error::last_os_error());
            }
            let _sid = LocalAllocation(text.cast());
            let mut length = 0;
            while *text.add(length) != 0 {
                length += 1;
            }
            let sid = String::from_utf16_lossy(slice::from_raw_parts(text, length));
            let sddl: Vec<_> = format!("D:P(A;;GA;;;{sid})")
                .encode_utf16()
                .chain([0])
                .collect();
            let mut descriptor = ptr::null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut descriptor,
                ptr::null_mut(),
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(LocalAllocation(descriptor))
        }
    }

    fn pipe(name: &str, first: bool) -> io::Result<NamedPipeServer> {
        let descriptor = owner_security()?;
        let mut attrs = SECURITY_ATTRIBUTES {
            nLength: mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: 0,
        };
        // CreateNamedPipe consumes these attributes synchronously. Every
        // instance, including replacements, uses the same owner-only DACL.
        unsafe {
            ServerOptions::new()
                .first_pipe_instance(first)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(
                    name,
                    (&mut attrs as *mut SECURITY_ATTRIBUTES).cast(),
                )
        }
    }

    pub struct Listener {
        instance: NamedPipeServer,
        name: String,
        descriptor: PathBuf,
    }

    impl Listener {
        pub fn bind(directory: &Path) -> io::Result<Self> {
            let name = format!(r"\\.\pipe\ctxflow-v1-{}", Uuid::new_v4());
            let instance = pipe(&name, true)?;
            let descriptor = directory.join("daemon-v1.endpoint");
            let temporary = directory.join(format!("pipe-{}.tmp", Uuid::new_v4()));
            let result =
                fs::write(&temporary, &name).and_then(|()| fs::rename(&temporary, &descriptor));
            if result.is_err() {
                let _ = fs::remove_file(&temporary);
            }
            result?;
            Ok(Self {
                instance,
                name,
                descriptor,
            })
        }

        pub async fn accept(&mut self) -> io::Result<Box<dyn Stream>> {
            if let Err(error) = self.instance.connect().await {
                if matches!(
                    error.kind(),
                    io::ErrorKind::BrokenPipe
                        | io::ErrorKind::ConnectionAborted
                        | io::ErrorKind::ConnectionReset
                ) {
                    self.instance = pipe(&self.name, false)?;
                }
                return Err(error);
            }
            let next = pipe(&self.name, false)?;
            let connected = mem::replace(&mut self.instance, next);
            Ok(Box::new(connected))
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.descriptor);
        }
    }
}

pub use implementation::Listener;
