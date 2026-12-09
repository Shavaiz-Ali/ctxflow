param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\\\\\.\\pipe\\ctxflow-v1-[0-9a-f-]{36}$')]
    [string] $Pipe
)
$ErrorActionPreference = 'Stop'

# This runs only on an explicitly enabled disposable Windows test host.
# Use a temporary standard account so the probe has a genuinely different SID.
$name = 'ctxflow-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$password = ConvertTo-SecureString ('aA1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$created = $false
try {
    $account = New-LocalUser -Name $name -Password $password -Description 'Temporary CtxFlow IPC test'
    $created = $true
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (-not (Get-LocalGroupMember -Group $users | Where-Object SID -EQ $account.SID)) {
        Add-LocalGroupMember -Group $users -Member $account
    }
    $credential = [pscredential]::new("$env:COMPUTERNAME\$name", $password)
    $pipeName = $Pipe.Substring('\\.\pipe\'.Length)
    $probe = @"
if ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq '$owner') { exit 11 }
`$pipe = [IO.Pipes.NamedPipeClientStream]::new('.', '$pipeName', [IO.Pipes.PipeDirection]::InOut)
try {
    `$pipe.Connect(3500)
    exit 12
} catch {
    `$errorValue = `$_.Exception
    while (`$errorValue.InnerException) { `$errorValue = `$errorValue.InnerException }
    if (`$errorValue -is [UnauthorizedAccessException] -or `$errorValue.HResult -eq -2147024891) { exit 0 }
    exit 13
} finally {
    `$pipe.Dispose()
}
"@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($probe))
    $powershell = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $result = Start-Process -FilePath $powershell -Credential $credential -WorkingDirectory $env:WINDIR -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', $encoded
    if (-not $result.WaitForExit(10000)) {
        $result.Kill()
        throw 'The distinct-account named pipe probe timed out.'
    }
    if ($result.ExitCode -ne 0) {
        throw "The second Windows account did not get access denied (probe exit $($result.ExitCode))."
    }
} finally {
    if ($created) { Remove-LocalUser -Name $name }
}
