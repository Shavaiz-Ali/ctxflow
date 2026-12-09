mod live;
mod platform;

use ctxflow_ipc::{
    DaemonStatus, ErrorCode, MAX_FRAME, Method, Request, Response, ResultBody, VERSION, decode,
    read_frame, write_response,
};
use notify::{RecursiveMode, Watcher};
use platform::{Listener, Stream};
use rusqlite::{Connection, OpenFlags};
use std::{
    collections::{HashMap, HashSet},
    error::Error,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{io::AsyncReadExt, sync::watch, task::JoinSet, time::timeout};
use tracing::{info, warn};
use uuid::Uuid;

const IO_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_CLIENTS: usize = 32;

struct State {
    database: PathBuf,
    sessions: Mutex<HashSet<(Uuid, Uuid)>>,
    git_changes: Arc<AtomicU64>,
    pulse: watch::Sender<u64>,
    subscribers: Mutex<HashMap<Uuid, usize>>,
}

fn private_file(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Expected a regular CtxFlow file.",
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SQLite and its native lock belong to the invoking user.
        if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o077 != 0 {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "CtxFlow files must be owner-private.",
            ));
        }
    }
    Ok(())
}

fn database(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::from_millis(700))?;
    conn.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")?;
    Ok(conn)
}

fn read_sequence(row: &rusqlite::Row<'_>, column: usize) -> rusqlite::Result<u64> {
    // SQLite INTEGER is signed. The protocol only exposes nonnegative cursors.
    let value: i64 = row.get(column)?;
    u64::try_from(value).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(column, value))
}

fn status(path: &Path, sessions: usize, git_changes: u64) -> rusqlite::Result<DaemonStatus> {
    let conn = database(path)?;
    let schema_version = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let event_sequence = conn.query_row(
        "SELECT coalesce(max(sequence),0) FROM context_events",
        [],
        |row| read_sequence(row, 0),
    )?;
    Ok(DaemonStatus {
        pid: std::process::id(),
        schema_version,
        event_sequence,
        active_sessions: sessions,
        git_changes,
    })
}

fn acquire(directory: &Path) -> Result<Connection, Box<dyn Error>> {
    let path = directory.join("daemon-lock.sqlite");
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(&path) {
        Ok(_) => {}
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
        Err(err) => return Err(err.into()),
    }
    private_file(&path)?;
    // Reuse the Phase 1 lock to exclude a still-running Node daemon during
    // migration. This transaction never locks the application database.
    let lock = Connection::open(&path)?;
    lock.busy_timeout(Duration::ZERO)?;
    lock.execute_batch("BEGIN IMMEDIATE;").map_err(|error| {
        if error.sqlite_error_code() == Some(rusqlite::ErrorCode::DatabaseBusy) {
            io::Error::new(
                io::ErrorKind::AlreadyExists,
                "A CtxFlow daemon is already running for this data directory.",
            )
        } else {
            io::Error::other(error)
        }
    })?;
    Ok(lock)
}

fn watch_git(state: &State, worktree: &Path) -> Result<impl Watcher, Box<dyn Error>> {
    let worktree = fs::canonicalize(worktree)?;
    #[cfg(windows)]
    let worktree = PathBuf::from(worktree.to_string_lossy().trim_start_matches(r"\\?\"));
    let conn = database(&state.database)?;
    let git_dir: String = conn.query_row(
        "SELECT git_dir FROM worktrees WHERE path = ?1 AND active = 1",
        [worktree.to_string_lossy().as_ref()],
        |row| row.get(0),
    )?;
    let git_dir = PathBuf::from(git_dir);
    let head = git_dir.join("HEAD");
    let changes = Arc::clone(&state.git_changes);
    let mut last: Option<Instant> = None;
    // Watch one metadata directory without recursing. Only HEAD changes are
    // counted. Source files, secrets and other Git metadata are never read.
    let mut observer = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event
            && (event.kind.is_create() || event.kind.is_modify() || event.kind.is_remove())
            && event.paths.contains(&head)
            && last.is_none_or(|time| time.elapsed() >= Duration::from_millis(250))
        {
            last = Some(Instant::now());
            changes.fetch_add(1, Ordering::Relaxed);
        }
    })?;
    observer.watch(&git_dir, RecursiveMode::NonRecursive)?;
    Ok(observer)
}

fn dispatch(state: &State, request: Request) -> Response {
    let id = request.id;
    let unavailable = || {
        Response::error(
            Some(id),
            ErrorCode::Unavailable,
            "Local database or registry unavailable.",
        )
    };
    let not_found = || {
        Response::error(
            Some(id),
            ErrorCode::NotFound,
            "The registered record was not found.",
        )
    };
    let accepted = || Response::ok(id, ResultBody::Accepted { accepted: true });
    match request.method {
        Method::Negotiate => Response::ok(
            id,
            ResultBody::Negotiation {
                versions: [VERSION],
            },
        ),
        Method::Health => {
            let Ok(sessions) = state.sessions.lock() else {
                return unavailable();
            };
            match status(
                &state.database,
                sessions.len(),
                state.git_changes.load(Ordering::Relaxed),
            ) {
                Ok(value) => Response::ok(id, ResultBody::Health(value)),
                Err(_) => unavailable(),
            }
        }
        Method::Shutdown => accepted(),
        Method::RegisterSession(session) => {
            let key = (session.project_id, session.session_id);
            let lookup = database(&state.database).and_then(|conn| conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_sessions WHERE project_id=?1 AND id=?2 AND status='active')",
                [key.0.to_string(), key.1.to_string()], |row| row.get::<_, bool>(0)));
            match lookup {
                Ok(true) => {
                    let Ok(mut sessions) = state.sessions.lock() else {
                        return unavailable();
                    };
                    if sessions.len() >= 4096 && !sessions.contains(&key) {
                        return unavailable();
                    }
                    sessions.insert(key);
                    accepted()
                }
                Ok(false) => not_found(),
                Err(_) => unavailable(),
            }
        }
        Method::UnregisterSession(session) => {
            let Ok(mut sessions) = state.sessions.lock() else {
                return unavailable();
            };
            sessions.remove(&(session.project_id, session.session_id));
            accepted()
        }
        Method::NotifyEvent(event) => {
            let Ok(serde_json::Value::String(event_type)) = serde_json::to_value(event.event_type)
            else {
                return unavailable();
            };
            match database(&state.database).and_then(|conn| conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM context_events WHERE project_id=?1 AND id=?2 AND event_type=?3)",
                [event.project_id.to_string(), event.event_id.to_string(), event_type], |row| row.get::<_, bool>(0))) {
                Ok(true) => {
                    state.pulse.send_modify(|revision| *revision = revision.wrapping_add(1));
                    accepted()
                }
                Ok(false) => not_found(),
                Err(_) => unavailable(),
            }
        }
        Method::LiveStatus(reference) => {
            match database(&state.database).and_then(|conn| {
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1)",
                    [reference.project_id.to_string()],
                    |row| row.get::<_, bool>(0),
                )
            }) {
                Ok(true) => match state.subscribers.lock() {
                    Ok(counts) => Response::ok(
                        id,
                        ResultBody::LiveStatus {
                            subscriptions: counts.get(&reference.project_id).copied().unwrap_or(0),
                        },
                    ),
                    Err(_) => unavailable(),
                },
                Ok(false) => not_found(),
                Err(_) => unavailable(),
            }
        }
        Method::WatchContext(_) => unavailable(),
        Method::Subscribe(_) => Response::error(
            Some(id),
            ErrorCode::NotSupported,
            "Live subscriptions are not available.",
        ),
    }
}

async fn client(mut stream: Box<dyn Stream>, state: Arc<State>, stop: watch::Sender<bool>) {
    let frame = match timeout(IO_TIMEOUT, read_frame(&mut stream)).await {
        Ok(Ok(value)) => value,
        _ => {
            let response = Response::error(
                None,
                ErrorCode::InvalidRequest,
                "Missing or oversized IPC frame.",
            );
            let _ = timeout(IO_TIMEOUT, write_response(&mut stream, &response)).await;
            return;
        }
    };
    debug_assert!(frame.len() < MAX_FRAME);
    let (response, shutdown) = match decode(&frame) {
        Ok(Request {
            id,
            method: Method::WatchContext(query),
        }) => {
            // A closed client drops its subscription without waiting for the
            // deadline. The per-connection request does not hold SQLite open.
            let mut abandoned = [0u8; 1];
            let response = tokio::select! {
                response = live::read(&state,id,Arc::new(query)) => response,
                _ = stream.read(&mut abandoned) => return,
            };
            (response, false)
        }
        Ok(request) => {
            let shutdown = matches!(&request.method, Method::Shutdown);
            let id = request.id;
            let response = tokio::task::spawn_blocking(move || dispatch(&state, request))
                .await
                .unwrap_or_else(|_| {
                    Response::error(
                        Some(id),
                        ErrorCode::Unavailable,
                        "Request could not be completed.",
                    )
                });
            (response, shutdown)
        }
        Err(error) => (error, false),
    };
    let _ = timeout(IO_TIMEOUT, write_response(&mut stream, &response)).await;
    if shutdown {
        let _ = stop.send(true);
    }
}

async fn signal() -> io::Result<()> {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
        tokio::select! { result = tokio::signal::ctrl_c() => result, _ = term.recv() => Ok(()) }
    }
    #[cfg(windows)]
    {
        tokio::signal::ctrl_c().await
    }
}

async fn serve(directory: &Path, watch: Option<&Path>) -> Result<(), Box<dyn Error>> {
    let info = fs::symlink_metadata(directory)?;
    if !info.is_dir() {
        return Err("The data directory must be an existing regular directory.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // Validate the directory before opening or creating any file in it.
        if info.uid() != unsafe { libc::geteuid() } || info.mode() & 0o077 != 0 {
            return Err("The data directory must be owner-private.".into());
        }
    }
    let _lock = acquire(directory)?;
    let database_path = directory.join("context.sqlite");
    private_file(&database_path)?;
    status(&database_path, 0, 0)?;
    let _wake_marker = live::WakeMarker::create(directory).ok();
    let (pulse, _) = watch::channel(0);
    let _live_watcher = live::watcher(directory, pulse.clone()).ok();
    let state = Arc::new(State {
        pulse,
        subscribers: Mutex::new(HashMap::new()),
        database: database_path,
        sessions: Mutex::new(HashSet::new()),
        git_changes: Arc::new(AtomicU64::new(0)),
    });
    let _watcher = watch.map(|path| watch_git(&state, path)).transpose()?;
    let mut listener = Listener::bind(directory)?;
    let (stop, mut stopped) = watch::channel(false);
    let mut clients = JoinSet::new();
    let signal = signal();
    tokio::pin!(signal);
    info!("CtxFlow daemon is listening");
    loop {
        tokio::select! {
            biased;
            _ = stopped.changed() => break,
            result = &mut signal => { result?; break; },
            _ = clients.join_next(), if !clients.is_empty() => {},
            connected = listener.accept() => match connected {
                Ok(stream) if clients.len() < MAX_CLIENTS => { clients.spawn(client(stream, Arc::clone(&state), stop.clone())); },
                Ok(_) => {},
                Err(err) if matches!(err.kind(), io::ErrorKind::BrokenPipe | io::ErrorKind::ConnectionAborted | io::ErrorKind::ConnectionReset) => {},
                Err(err) if err.kind() == io::ErrorKind::PermissionDenied => warn!("IPC peer access denied"),
                Err(err) => return Err(err.into()),
            }
        }
    }
    drop(listener);
    clients.shutdown().await;
    Ok(())
}

fn settings() -> Result<(PathBuf, Option<PathBuf>), &'static str> {
    let mut args = std::env::args_os().skip(1);
    let Some(flag) = args.next() else {
        return Err("Use ctxflow daemon start or supply --data-dir <absolute path>.");
    };
    if flag != "--data-dir" {
        return Err("Use --data-dir <absolute path>.");
    }
    let data = args
        .next()
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or("Use an absolute data directory.")?;
    let watch = match args.next() {
        None => None,
        Some(flag) if flag == "--watch-worktree" => Some(
            args.next()
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .ok_or("Use an absolute worktree path.")?,
        ),
        _ => return Err("Unknown daemon argument."),
    };
    if args.next().is_some() {
        return Err("Unknown daemon argument.");
    }
    Ok((data, watch))
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    // Staging checks the compiled version without opening a database.
    if std::env::args_os().skip(1).eq(["--version"]) {
        println!("ctxflow-daemon {}", env!("CARGO_PKG_VERSION"));
        return std::process::ExitCode::SUCCESS;
    }
    tracing_subscriber::fmt()
        .with_writer(io::stderr)
        .without_time()
        .init();
    let result = match settings() {
        Ok((directory, watch)) => serve(&directory, watch.as_deref()).await,
        Err(error) => Err(error.into()),
    };
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("CtxFlow daemon: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
