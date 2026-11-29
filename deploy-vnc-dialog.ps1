$ErrorActionPreference = 'Continue'
$repo = 'C:\Users\PC\Desktop\KamanRider'
$logs = 'C:\ProgramData\KamenRaider\logs'
$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
$log = Join-Path $logs "vnc-deploy-$stamp.log"
$backupRoot = 'C:\ProgramData\KamenRaider\vnc-deploy-backup-' + $stamp
New-Item -ItemType Directory -Force $logs, $backupRoot | Out-Null
function Log([string]$m) { $line = "[$(Get-Date -Format o)] $m"; Add-Content -LiteralPath $log -Value $line; Write-Host $line }
function Fail([string]$m) { Log "FAILED: $m"; throw $m }

try {
  Set-Location $repo
  $env:PATH = "C:\Program Files\nodejs;C:\ProgramData\KamenRaider\tools;C:\Program Files\dotnet;$env:PATH"
  $env:CI = '1'
  $pnpm = 'C:\ProgramData\KamenRaider\tools\pnpm.cmd'
  $node = 'C:\Program Files\nodejs\node.exe'
  & git config --global --add safe.directory $repo 2>$null
  Log "deploy start current=$(git rev-parse --short HEAD)"

  Stop-ScheduledTask -TaskName 'KamenRaider Web' -ErrorAction SilentlyContinue
  Stop-ScheduledTask -TaskName 'KamenRaider Controller' -ErrorAction SilentlyContinue
  Get-NetTCPConnection -State Listen -LocalPort 3000,5081,7443 -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique |
    ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
  Log 'services stopped'

  Copy-Item '.env.local' $backupRoot -Force -ErrorAction SilentlyContinue
  Copy-Item 'data\auth.sqlite','data\auth.sqlite-shm','data\auth.sqlite-wal','data\.auth-secret' $backupRoot -Force -ErrorAction SilentlyContinue
  Copy-Item 'data\controller.sqlite','data\controller.sqlite.restore-epoch' $backupRoot -Force -ErrorAction SilentlyContinue
  Copy-Item 'public\agent\controller-root.cer' $backupRoot -Force -ErrorAction SilentlyContinue
  Log "backup=$backupRoot"

  Log 'fetch/reset origin/master'
  & git fetch origin 2>$null | Out-Null
  & git reset --hard origin/master 2>$null | Select-Object -Last 1
  if ($LASTEXITCODE -ne 0) { Fail "git reset exit $LASTEXITCODE" }
  Log "head=$(git rev-parse --short HEAD)"

  Copy-Item "$backupRoot\.env.local" '.env.local' -Force
  foreach ($file in @('auth.sqlite','auth.sqlite-shm','auth.sqlite-wal','.auth-secret')) {
    if (Test-Path -LiteralPath "$backupRoot\$file") { Copy-Item -LiteralPath "$backupRoot\$file" -Destination "data\$file" -Force }
  }
  if (Test-Path -LiteralPath "$backupRoot\controller-root.cer") {
    Copy-Item -LiteralPath "$backupRoot\controller-root.cer" -Destination 'public\agent\controller-root.cer' -Force
  }

  $sha = (Get-Content 'public\agent\AgentPackage.sha256' -Raw).Trim()
  $envPath = Join-Path $repo '.env.local'
  $text = [IO.File]::ReadAllText($envPath)
  $text = [regex]::Replace($text, '(?m)^AGENT_PACKAGE_SHA256=.*$', "AGENT_PACKAGE_SHA256=$sha")
  [IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
  Log "package sha=$sha"

  Log 'pnpm install --frozen-lockfile'
  & $pnpm install --frozen-lockfile *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "pnpm install exit $LASTEXITCODE" }

  Log 'clean stale Next output + pnpm build'
  Remove-Item '.next-local' -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item 'tsconfig.tsbuildinfo' -Force -ErrorAction SilentlyContinue
  & $pnpm build *>> $log
  if ($LASTEXITCODE -ne 0) { Fail "pnpm build exit $LASTEXITCODE" }

  # Fresh empty Controller DB. Auth DB (users/sessions/settings) is kept from the backup above.
  Log 'removing Controller DB for a fresh empty database'
  foreach ($file in @('data\controller.sqlite','data\controller.sqlite.restore-epoch','data\controller.sqlite-wal','data\controller.sqlite-shm','data\controller.sqlite.active.lock','data\controller.sqlite.maintenance.lock')) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
  }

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

  $verify = Join-Path $env:TEMP 'kr-verify-vnc-db.js'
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
  if ($LASTEXITCODE -ne 0) { Fail "DB verify exit $LASTEXITCODE" }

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
