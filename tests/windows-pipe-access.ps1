param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\\\\\.\\pipe\\ctxflow-v1-[0-9a-f-]{36}$')]
    [string] $Pipe
)
$ErrorActionPreference = 'Stop'

# Use a Windows logon token from a temporary standard account. The live
# pipe is opened on the impersonating thread, under the account's own SID.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

public static class CtxFlowPipeProbe
{
    private const int InteractiveLogon = 2;
    private const int DefaultLogonProvider = 0;
    private const uint ReadWriteAccess = 0xC0000000;
    private const uint OpenExisting = 3;
    private const int AccessDenied = 5;

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool LogonUser(
        string user, string domain, IntPtr password, int logonType,
        int provider, out SafeAccessTokenHandle token);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool ImpersonateLoggedOnUser(SafeAccessTokenHandle token);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool RevertToSelf();

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFile(
        string name, uint access, uint share, IntPtr attributes,
        uint disposition, uint flags, IntPtr template);

    public static void ExpectDenied(
        string name, SecureString password, string accountSid, string pipe)
    {
        string ownerSid;
        using (var owner = WindowsIdentity.GetCurrent())
            ownerSid = owner.User.Value;

        SafeAccessTokenHandle token;
        var secret = Marshal.SecureStringToGlobalAllocUnicode(password);
        try
        {
            if (!LogonUser(name, ".", secret, InteractiveLogon, DefaultLogonProvider, out token))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        finally
        {
            Marshal.ZeroFreeGlobalAllocUnicode(secret);
        }

        using (token)
        {
            if (!ImpersonateLoggedOnUser(token))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            try
            {
                using (var caller = WindowsIdentity.GetCurrent())
                    if (caller.User.Value != accountSid || caller.User.Value == ownerSid)
                        throw new InvalidOperationException("The IPC probe did not switch to the test account.");

                using (var handle = CreateFile(
                    pipe, ReadWriteAccess, 0, IntPtr.Zero, OpenExisting, 0, IntPtr.Zero))
                {
                    int result = Marshal.GetLastWin32Error();
                    if (!handle.IsInvalid)
                        throw new InvalidOperationException("The distinct Windows account could open the named pipe.");
                    if (result != AccessDenied)
                        throw new Win32Exception(result, "The pipe did not reject the second account with access denied.");
                }
            }
            finally
            {
                if (!RevertToSelf())
                    throw new Win32Exception(Marshal.GetLastWin32Error());
            }
        }
    }
}
'@

$name = 'ctxflow-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$password = ConvertTo-SecureString ('aA1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
$created = $false
try {
    $account = New-LocalUser -Name $name -Password $password -Description 'Temporary CtxFlow IPC test'
    $created = $true
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (-not (Get-LocalGroupMember -Group $users | Where-Object SID -EQ $account.SID)) {
        Add-LocalGroupMember -Group $users -Member $account
    }
    [CtxFlowPipeProbe]::ExpectDenied($name, $password, $account.SID.Value, $Pipe)
} finally {
    if ($created) { Remove-LocalUser -Name $name }
    $password.Dispose()
}
