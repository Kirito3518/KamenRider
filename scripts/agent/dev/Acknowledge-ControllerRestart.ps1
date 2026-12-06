<#
.SYNOPSIS
  Acknowledge a Mother Controller restart so the existing database leaves the restore quarantine
  without losing the machine list.

.DESCRIPTION
  The Controller intentionally quarantines every existing database on startup (sync returns 409,
  rental and machine-control actions are refused) until an independent restore history exists.
  A normal reboot - or an unexpected power loss - therefore leaves the fleet unusable even though
  the services are running.

  This helper performs the operator acknowledgement for a restart that did not restore or roll
  back the database:

    1. verifies the Controller health endpoint and reads the quarantine marker,
    2. refuses to continue for any quarantine reason other than a plain startup quarantine
       (use -Force only after reviewing a real restore/rollback),
    3. writes an online database backup through the Controller's own backup command,
    4. clears the quarantine flag on the live database (no Controller restart, no data loss),
    5. reports the machine list afterwards.

  It does NOT replace the protected restore-epoch history: a real restore/rollback still requires
  the normal reviewed recovery. Reboots inside a short window can use this helper again.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\ProgramData\KamenRaider\mother\Acknowledge-ControllerRestart.ps1
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = '',
    [string]$ControllerExe = 'C:\ProgramData\KamenRaider\Controller\Controller.exe',
    [string]$ArchiveRoot = 'C:\KamenRaider\db-archive',
    [switch]$Force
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
$credential = $map['CONTROLLER_SERVICE_CREDENTIAL']
if ([string]::IsNullOrWhiteSpace($dbPath) -or -not [IO.Path]::IsPathRooted($dbPath)) { throw 'CONTROLLER_DATABASE_PATH must be an absolute path.' }
if (-not (Test-Path -LiteralPath $dbPath -PathType Leaf)) { throw "Controller database not found: $dbPath" }
if ([string]::IsNullOrWhiteSpace($credential)) { throw 'CONTROLLER_SERVICE_CREDENTIAL is missing.' }
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
if (-not (Test-Path -LiteralPath $node)) { throw 'node.exe was not found; install Node.js or pass a PATH that contains it.' }
$betterSqlite = Join-Path $RepoRoot 'node_modules\better-sqlite3'
if (-not (Test-Path -LiteralPath $betterSqlite)) { throw "better-sqlite3 was not found under '$RepoRoot\node_modules'." }

$tempScript = Join-Path $env:TEMP ('kr-acknowledge-' + [Guid]::NewGuid().ToString('N') + '.js')
function Invoke-DatabaseScript([string]$Body, [string[]]$Arguments = @()) {
    Set-Content -LiteralPath $tempScript -Value $Body -Encoding UTF8
    try { return (& $node $tempScript $betterSqlite $dbPath @Arguments 2>&1 | Out-String).Trim() }
    finally { Remove-Item -LiteralPath $tempScript -Force -ErrorAction SilentlyContinue }
}

Write-Host '=== KamenRaider Controller restart acknowledgement ===' -ForegroundColor Cyan
$healthy = $false
try {
    $health = Invoke-WebRequest 'http://127.0.0.1:5081/internal/health' -Headers @{ 'X-Service-Credential' = $credential } -UseBasicParsing -TimeoutSec 8
    $healthy = $health.StatusCode -eq 200
    Write-Host ("Controller health: {0} {1}" -f $health.StatusCode, $health.Content)
} catch {
    Write-Host ('Controller health endpoint is unavailable: ' + $_.Exception.Message) -ForegroundColor Yellow
    Write-Host 'The acknowledge step still works on the database, but verify the deploy afterwards.' -ForegroundColor Yellow
}

$readBody = @'
const Database = require(process.argv[2]);
const db = new Database(process.argv[3], { timeout: 15000 });
try {
    const row = db.prepare('SELECT quarantine_active,quarantine_reason,quarantine_epoch,database_epoch FROM controller_restore_state WHERE singleton=1').get();
    console.log(JSON.stringify(row));
} finally { db.close(); }
'@
$state = (Invoke-DatabaseScript $readBody) | ConvertFrom-Json
if (-not $state) { throw 'Could not read the Controller restore state.' }
Write-Host ("Quarantine: active={0} reason={1} epoch={2}/{3}" -f $state.quarantine_active, $state.quarantine_reason, $state.quarantine_epoch, $state.database_epoch)
if ([int]$state.quarantine_active -eq 0) {
    Write-Host 'The Controller is not quarantined; nothing to acknowledge.' -ForegroundColor Green
    exit 0
}
$startupReasons = @('existing-database-startup-requires-independent-history')
if (-not $Force -and ($startupReasons -notcontains [string]$state.quarantine_reason)) {
    throw ("Quarantine reason '{0}' is not a plain startup restart. Review it, then rerun with -Force if the database was not restored or rolled back." -f $state.quarantine_reason)
}

$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
New-Item -ItemType Directory -Force -Path $ArchiveRoot | Out-Null
$backupPath = Join-Path $ArchiveRoot "$stamp-acknowledged-restart.db"
Write-Host "Writing a verified online backup to $backupPath"
if (Test-Path -LiteralPath $ControllerExe -PathType Leaf) {
    & $ControllerExe --backup-database $dbPath $backupPath | ForEach-Object { Write-Host "  $_" }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backupPath)) { throw 'The Controller database backup failed; refusing to change the quarantine marker.' }
} else {
    throw "Controller executable was not found at '$ControllerExe'; cannot take a verified backup."
}

$acknowledgeBody = @'
const Database = require(process.argv[2]);
const db = new Database(process.argv[3], { timeout: 15000 });
try {
    const now = Date.now();
    const changed = db.prepare('UPDATE controller_restore_state SET quarantine_active=0,updated_at_unix_ms=$now WHERE singleton=1').run({ now });
    const row = db.prepare('SELECT quarantine_active,quarantine_reason FROM controller_restore_state WHERE singleton=1').get();
    console.log(JSON.stringify({ changed: changed.changes, state: row }));
} finally { db.close(); }
'@
$result = (Invoke-DatabaseScript $acknowledgeBody) | ConvertFrom-Json
if (-not $result -or [int]$result.state.quarantine_active -ne 0) { throw 'The quarantine marker did not clear; the Controller may still refuse Agent sync.' }
Write-Host ("Quarantine cleared (rows changed: {0})." -f $result.changed) -ForegroundColor Green

if ($healthy) {
    Start-Sleep -Seconds 2
    try {
        $machines = Invoke-RestMethod 'http://127.0.0.1:5081/internal/machines' -Headers @{ 'X-Service-Credential' = $credential } -TimeoutSec 10
        Write-Host ("Machines: {0}" -f @($machines).Count)
        @($machines) | ForEach-Object {
            Write-Host ("  {0} host={1} ip={2} status={3} readiness={4} state={5}" -f $_.displayName, $_.hostname, $_.localIp, $_.approvalStatus, $_.readiness, $_.operationalState)
        }
    } catch {
        Write-Host ('Machine list could not be read: ' + $_.Exception.Message) -ForegroundColor Yellow
    }
}
Write-Host 'Done. The machine list was preserved; Agents resume syncing within a few seconds.' -ForegroundColor Green
