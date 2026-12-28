# Windows PowerShell 5.1. Uses the current user's OpenSSH agent and known_hosts.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_.@-]+$')][string]$Server,
    [string]$KeyFile = "$env:USERPROFILE\.ssh\id_ed25519",
    [string]$BackupDirectory = "$env:USERPROFILE\IB-Backups",
    [switch]$Install
)
$ErrorActionPreference = 'Stop'
$ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
$scp = Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe'
$options = @('-i', $KeyFile, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3')
New-Item -ItemType Directory -Force -Path $BackupDirectory | Out-Null
$lock = $null
$partial = $null
try {
    # Serializes manual and scheduled runs without changing other files.
    $lock = [IO.File]::Open((Join-Path $BackupDirectory 'backup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    $python = @'
import hashlib, json, re, sqlite3
from pathlib import Path
root = Path('/var/lib/ib-storage/backups')
files = sorted(p for p in root.glob('*.sqlite3') if re.fullmatch(r'\d{8}-\d{6}\.sqlite3', p.name))
if not files:
    raise SystemExit('No VPS backup exists yet')
p = files[-1]
with sqlite3.connect(p.as_uri() + '?mode=ro', uri=True) as db:
    if db.execute('pragma integrity_check').fetchall() != [('ok',)]:
        raise SystemExit('VPS backup integrity check failed')
    count, revision = db.execute('select count(*), max(revision) from snapshots').fetchone()
    if not count:
        raise SystemExit('VPS backup contains no uploaded IB snapshots; upload IB data and create a new VPS backup first')
h = hashlib.sha256()
with p.open('rb') as f:
    for block in iter(lambda: f.read(1048576), b''):
        h.update(block)
print(json.dumps(dict(name=p.name, size=p.stat().st_size, sha256=h.hexdigest(), revision=revision)))
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($python))
    $command = "python3 -c 'import base64;exec(base64.b64decode(""$encoded""))'"
    $raw = & $ssh @options $Server $command
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect the VPS backup. Existing local copies were kept.' }
    $meta = ($raw -join "`n") | ConvertFrom-Json
    if ($meta.name -notmatch '^\d{8}-\d{6}\.sqlite3$' -or $meta.sha256 -notmatch '^[a-f0-9]{64}$' -or [long]$meta.size -le 0 -or [long]$meta.revision -lt 1) {
        throw 'Invalid VPS backup metadata.'
    }
    $copies = @(Get-ChildItem -LiteralPath $BackupDirectory -File | Where-Object { $_.Name -match '^ib-\d{8}-\d{6}-[a-f0-9]{12}\.sqlite3$' } | Sort-Object Name -Descending)
    if ($copies.Count -gt 0 -and (Get-FileHash -LiteralPath $copies[0].FullName -Algorithm SHA256).Hash -eq $meta.sha256) {
        Write-Host "Local backup already matches VPS revision $($meta.revision)."
    } else {
        $partial = Join-Path $BackupDirectory ('.download-' + [guid]::NewGuid().ToString('N') + '.partial')
        & $scp @options "${Server}:/var/lib/ib-storage/backups/$($meta.name)" $partial
        if ($LASTEXITCODE -ne 0) { throw 'Backup download failed. Existing local copies were kept.' }
        if ((Get-Item -LiteralPath $partial).Length -ne [long]$meta.size -or (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $meta.sha256) {
            throw 'Backup checksum mismatch. Existing local copies were kept.'
        }
        $name = 'ib-' + $meta.name.Replace('.sqlite3','') + '-' + $meta.sha256.Substring(0,12) + '.sqlite3'
        $destination = Join-Path $BackupDirectory $name
        if (Test-Path -LiteralPath $destination) { throw 'Destination already exists; no existing backup was replaced.' }
        [IO.File]::Move($partial, $destination)
        $partial = $null
        # Prune only this script's verified backup filenames, after publishing the new copy.
        $copies = @(Get-ChildItem -LiteralPath $BackupDirectory -File | Where-Object { $_.Name -match '^ib-\d{8}-\d{6}-[a-f0-9]{12}\.sqlite3$' } | Sort-Object Name -Descending)
        $copies | Select-Object -Skip 2 | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
        Write-Host "Backup verified: $destination (VPS revision $($meta.revision))"
    }
    Set-Content -LiteralPath (Join-Path $BackupDirectory 'last-success.txt') -Value (Get-Date -Format o) -Encoding ASCII
    if ($Install) {
        foreach ($value in @($PSCommandPath, $Server, $KeyFile, $BackupDirectory)) {
            if ($value.Contains('"')) { throw 'Task arguments cannot contain quotation marks.' }
        }
        $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Server "' + $Server + '" -KeyFile "' + $KeyFile + '" -BackupDirectory "' + $BackupDirectory + '"'
        $action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Argument $arguments
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        $triggers = @((New-ScheduledTaskTrigger -Daily -At '18:00'), (New-ScheduledTaskTrigger -AtLogOn -User $user))
        $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10)
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName 'IB-Local-Backup' -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Description 'Pull verified IB VPS backups; retain latest and previous. Daily at 18:00 and at sign-in.' -Force | Out-Null
        Write-Host 'Daily task installed: IB-Local-Backup (18:00 local computer time, plus sign-in).'
    }
} catch {
    $message = (Get-Date -Format o) + ' ' + $_.Exception.Message
    Add-Content -LiteralPath (Join-Path $BackupDirectory 'backup-errors.log') -Value $message -Encoding UTF8
    Write-Error $message
    exit 1
} finally {
    if ($partial -and (Test-Path -LiteralPath $partial)) { Remove-Item -LiteralPath $partial -ErrorAction SilentlyContinue }
    if ($lock) { $lock.Dispose() }
}
