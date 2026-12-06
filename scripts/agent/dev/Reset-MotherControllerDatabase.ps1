<#
.SYNOPSIS
  Restart the Mother Controller with a fresh, non-quarantined database.

.DESCRIPTION
  The Controller intentionally quarantines every existing database on startup until an
  independent restore history exists. After a reboot (or any stop/start) the Controller can
  therefore reject Agent sync and rental actions until its database is reset.

  This helper stops the Controller, archives the current database files under
  <ArchiveRoot>\<timestamp>-manual-reset, starts it again and waits for the internal health
  endpoint. The machine list is NOT preserved: each Agent has to be reinstalled with a fresh
  install command. A reinstall keeps the Agent identity, so the web console updates the same
  machine entry instead of creating a duplicate.

.EXAMPLE
  # On the Mother, elevated (or from the scheduled-task context):
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\agent\dev\Reset-MotherControllerDatabase.ps1
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = '',
    [string]$ArchiveRoot = 'C:\KamenRaider\db-archive'
)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RepoRoot)) {
    $derived = ''
    try { $derived = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path } catch { }
    if ($derived -and (Test-Path -LiteralPath (Join-Path $derived '.env.local') -PathType Leaf)) {
        $RepoRoot = $derived
    } elseif (Test-Path -LiteralPath 'C:\Users\PC\Desktop\KamenRider\.env.local' -PathType Leaf) {
        $RepoRoot = 'C:\Users\PC\Desktop\KamenRider'
    } else {
        throw 'Pass -RepoRoot with the clone that contains .env.local.'
    }
}
$envFile = Join-Path $RepoRoot '.env.local'
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) { throw "Missing .env.local under '$RepoRoot'." }
$map = @{}
Get-Content -LiteralPath $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=(.*)$') { $map[$Matches[1]] = $Matches[2].Trim() }
}
$dbPath = $map['CONTROLLER_DATABASE_PATH']
if ([string]::IsNullOrWhiteSpace($dbPath) -or -not [IO.Path]::IsPathRooted($dbPath)) { throw 'CONTROLLER_DATABASE_PATH must be an absolute path.' }
$credential = $map['CONTROLLER_SERVICE_CREDENTIAL']
if ([string]::IsNullOrWhiteSpace($credential)) { throw 'CONTROLLER_SERVICE_CREDENTIAL is missing.' }

$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
$archive = Join-Path $ArchiveRoot "$stamp-manual-reset"
New-Item -ItemType Directory -Force -Path $archive | Out-Null
Write-Host "Archiving the current Controller database to $archive"
Stop-ScheduledTask -TaskName 'KamenRaider Controller' -ErrorAction SilentlyContinue
Start-Sleep -Seconds 3
Get-NetTCPConnection -State Listen -LocalPort 5081, 7443 -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
foreach ($suffix in @('', '-wal', '-shm', '.restore-epoch', '.restore-pending', '.active.lock', '.maintenance.lock')) {
    $candidate = $dbPath + $suffix
    if (Test-Path -LiteralPath $candidate) { Move-Item -LiteralPath $candidate -Destination (Join-Path $archive (Split-Path $candidate -Leaf)) -Force }
}
Start-ScheduledTask -TaskName 'KamenRaider Controller'
$healthy = $false
for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    try {
        $health = Invoke-WebRequest 'http://127.0.0.1:5081/internal/health' -Headers @{ 'X-Service-Credential' = $credential } -UseBasicParsing -TimeoutSec 5
        if ($health.StatusCode -eq 200) { $healthy = $true; break }
    } catch { }
}
if (-not $healthy) {
    Write-Host 'Controller did not become healthy. Last log lines:' -ForegroundColor Red
    Get-Content 'C:\ProgramData\KamenRaider\logs\controller-prod.log' -Tail 20 -ErrorAction SilentlyContinue
    exit 1
}
Write-Host "Controller health: $($health.Content)"
Write-Host 'Fresh Controller database is running outside restore quarantine. Reinstall the Agents with a new install command so they enroll again.' -ForegroundColor Green
