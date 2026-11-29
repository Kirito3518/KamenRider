$ErrorActionPreference = 'Continue'
$repo = 'C:\Users\PC\Desktop\KamanRider'
$logs = 'C:\ProgramData\KamenRaider\logs'
$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
$log = Join-Path $logs "web-deploy-$stamp.log"
$backupRoot = 'C:\ProgramData\KamenRaider\web-deploy-backup-' + $stamp
$dbArchive = 'C:\ProgramData\KamenRaider\db-archive\' + $stamp + '-fresh-web-deploy'
New-Item -ItemType Directory -Force $logs, $backupRoot, $dbArchive | Out-Null
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; Add-Content -LiteralPath $log -Value $line; Write-Host $line }
function Fail([string]$m) { Log "FAILED: $m"; throw $m }

try {
  Set-Location $repo
  $env:PATH = "C:\Program Files\nodejs;C:\ProgramData\KamenRaider\tools;C:\Program Files\dotnet;$env:PATH"
  $env:CI = '1'
  $pnpm = 'C:\ProgramData\KamenRaider\tools\pnpm.cmd'
  $node = 'C:\Program Files\nodejs\node.exe'
  $dotnet = 'C:\Program Files\dotnet\dotnet.exe'
  & git config --global --add safe.directory $repo 2>$null
  Log "deploy start repo=$repo current=$(git rev-parse --short HEAD)"

  # Stop the web first so auth.sqlite and .next-local are not in use.
  Stop-ScheduledTask -TaskName 'KamenRaider Web' -ErrorAction SilentlyContinue
  Stop-ScheduledTask -TaskName 'KamenRaider Controller' -ErrorAction SilentlyContinue
  Get-NetTCPConnection -State Listen -LocalPort 3000,5081,7443 -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
  Log 'web/controller stopped'

  # Back up runtime configuration and both databases before touching anything.
  Copy-Item '.env.local' $backupRoot -Force -ErrorAction SilentlyContinue
  Copy-Item 'data\controller.sqlite','data\controller.sqlite.restore-epoch','data\auth.sqlite','data\auth.sqlite-shm','data\auth.sqlite-wal','data\.auth-secret' $backupRoot -Force -ErrorAction SilentlyContinue
  Copy-Item 'public\agent\controller-root.cer' $backupRoot -Force -ErrorAction SilentlyContinue

  # Preserve the old controller DB/sidecar as an archive, then reset code from origin.
  foreach ($file in @('data\controller.sqlite','data\controller.sqlite.restore-epoch','data\controller.sqlite-wal','data\controller.sqlite-shm','data\controller.sqlite.active.lock','data\controller.sqlite.maintenance.lock')) {
    if (Test-Path -LiteralPath $file) { Copy-Item -LiteralPath $file -Destination $dbArchive -Force -ErrorAction SilentlyContinue }
  }
  Log "backup=$backupRoot dbArchive=$dbArchive"

  Log 'fetch/reset from origin/master'
  & git fetch origin 2>$null | Out-Null
  & git reset --hard origin/master 2>$null | Select-Object -Last 1
  if ($LASTEXITCODE -ne 0) { Fail "git reset exit $LASTEXITCODE" }
  Log "head=$(git rev-parse --short HEAD)"

  # Restore runtime-only files that are not part of source control.
  Copy-Item "$backupRoot\.env.local" '.env.local' -Force
  foreach ($file in @('auth.sqlite','auth.sqlite-shm','auth.sqlite-wal','.auth-secret')) {
    if (Test-Path -LiteralPath "$backupRoot\$file") { Copy-Item -LiteralPath "$backupRoot\$file" -Destination "data\$file" -Force }
  }
  if (Test-Path -LiteralPath "$backupRoot\controller-root.cer") {
    Copy-Item -LiteralPath "$backupRoot\controller-root.cer" -Destination 'public\agent\controller-root.cer' -Force
  }
  Log 'runtime env/auth/cert restored'

  Log 'pnpm install --frozen-lockfile'
  & $pnpm install --frozen-lockfile *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "pnpm install exit $LASTEXITCODE" }

  Log 'clean stale Next build output + pnpm build'
  Remove-Item '.next-local' -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item 'tsconfig.tsbuildinfo' -Force -ErrorAction SilentlyContinue
  & $pnpm build *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "pnpm build exit $LASTEXITCODE" }

  # Reset transaction/history rows in the web auth DB while preserving users, sessions,
  # top-up configuration and bank/PromptPay settings.
  Log 'clearing web auth history tables'
  $js = Join-Path $env:TEMP 'kr-clear-auth-history.js'
  @'
const Database = require(process.argv[2]);
const db = new Database(process.argv[3], { timeout: 15000 });
const tables = [
  'slip_verification_attempts',
  'rental_extension_payments',
  'rental_payment_requests',
  'rental_payments',
  'wallet_transactions',
  'topup_events',
  'topup_transactions',
  'topup_settings_audit'
];
db.pragma('foreign_keys = OFF');
const tx = db.transaction(() => {
  for (const table of tables) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if (exists) db.prepare(`DELETE FROM ${table}`).run();
  }
});
tx();
db.exec('VACUUM');
console.log(JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('topup_transactions','topup_events','wallet_transactions','rental_payments','rental_payment_requests','rental_extension_payments','slip_verification_attempts','topup_settings_audit')").all()));
db.close();
'@ | Set-Content -LiteralPath $js -Encoding UTF8
  & $node $js (Join-Path $repo 'node_modules\better-sqlite3') (Join-Path $repo 'data\auth.sqlite') *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "auth history cleanup exit $LASTEXITCODE" }

  # Start a fresh Controller database (no file, no restore sidecar -> no quarantine).
  Log 'removing old Controller database for a fresh start'
  foreach ($file in @('data\controller.sqlite','data\controller.sqlite.restore-epoch','data\controller.sqlite-wal','data\controller.sqlite-shm','data\controller.sqlite.active.lock','data\controller.sqlite.maintenance.lock')) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
  }
  if (Test-Path -LiteralPath 'data\controller.sqlite') { Fail 'Controller database file still present' }

  Log 'dotnet publish Controller'
  & $dotnet publish (Join-Path $repo 'services\Controller\Controller.csproj') -c Release -o 'C:\ProgramData\KamenRaider\Controller' *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "Controller publish exit $LASTEXITCODE" }

  Log 'start Controller'
  Start-ScheduledTask -TaskName 'KamenRaider Controller'
  $map = @{}
  Get-Content '.env.local' | ForEach-Object { if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=(.*)$') { $map[$Matches[1]] = $Matches[2].Trim() } }
  $headers = @{ 'X-Service-Credential' = $map['CONTROLLER_SERVICE_CREDENTIAL'] }
  $healthy = $false
  for ($i = 0; $i -lt 150; $i++) {
    Start-Sleep -Seconds 2
    try {
      $r = Invoke-WebRequest 'http://127.0.0.1:5081/internal/health' -Headers $headers -UseBasicParsing -TimeoutSec 5
      if ($r.StatusCode -eq 200) { $healthy = $true; break }
    } catch { }
  }
  if (-not $healthy) { Fail 'Controller did not become healthy' }
  Log 'Controller healthy'

  $verify = Join-Path $env:TEMP 'kr-verify-fresh-db.js'
  @'
const Database = require(process.argv[2]);
const db = new Database(process.argv[3], { timeout: 10000, readonly: true });
console.log('version=' + db.pragma('user_version', { simple: true }));
console.log('quarantine=' + JSON.stringify(db.prepare('SELECT quarantine_active,quarantine_reason FROM controller_restore_state').get()));
console.log('machines=' + db.prepare('SELECT COUNT(*) c FROM machines').get().c);
console.log('leases=' + db.prepare('SELECT COUNT(*) c FROM leases').get().c);
db.close();
'@ | Set-Content -LiteralPath $verify -Encoding UTF8
  & $node $verify (Join-Path $repo 'node_modules\better-sqlite3') (Join-Path $repo 'data\controller.sqlite') *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "fresh DB verify exit $LASTEXITCODE" }

  Log 'start Web'
  Start-ScheduledTask -TaskName 'KamenRaider Web'
  $web = $false
  for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep -Seconds 2
    try {
      $r = Invoke-WebRequest 'http://127.0.0.1:3000/login' -UseBasicParsing -TimeoutSec 5
      if ($r.StatusCode -eq 200) { $web = $true; break }
    } catch { }
  }
  if (-not $web) { Fail 'Web did not become healthy' }
  Log 'Web healthy'
  Log 'DEPLOY OK'
} catch {
  Log "DEPLOY FAILED: $($_.Exception.Message)"
  throw
}
