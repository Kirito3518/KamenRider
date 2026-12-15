# ============================================================================
#  Foundation Sunshine / 基地串流 - host app-list repair tool ("NO APPS" fix)
#
#  Moonlight shows "NO APPS" when the host answers /applist with an empty list.
#  On the host the app list is parsed from  <install>\config\apps.json .
#  The parser throws on:
#    * a missing top-level "env" node        -> "No such node (env)"
#    * an app entry without "name"           -> "No such node (name)"
#    * malformed JSON / UTF-8 BOM            -> "... (1): expected value"
#  Any throw makes the WHOLE list empty while pairing/connection still works.
#
#  Usage (run ON THE HOST PC, elevated PowerShell):
#     powershell -ExecutionPolicy Bypass -File .\fix-sunshine-app-list.ps1
#     powershell -ExecutionPolicy Bypass -File .\fix-sunshine-app-list.ps1 -Apply
#     powershell -ExecutionPolicy Bypass -File .\fix-sunshine-app-list.ps1 -Apply -RestoreBuiltIns
#     powershell -ExecutionPolicy Bypass -File .\fix-sunshine-app-list.ps1 -Apply -Yes -NoRestart
# ============================================================================
param(
  [string]$ConfigDir,
  [switch]$Apply,
  [switch]$RestoreBuiltIns,
  [switch]$ForceRebuild,
  [switch]$NoRestart,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$m) { Write-Host "[*] $m" -ForegroundColor Cyan }
function Write-Ok([string]$m)   { Write-Host "[+] $m" -ForegroundColor Green }
function Write-Warn2([string]$m){ Write-Host "[!] $m" -ForegroundColor Yellow }
function Write-Err2([string]$m) { Write-Host "[-] $m" -ForegroundColor Red }

function Get-SunshineBase {
  $candidates = New-Object System.Collections.Generic.List[string]
  try {
    $svc = Get-CimInstance Win32_Service -Filter "Name='SunshineService'"
    if ($svc -and $svc.PathName) {
      $p = $svc.PathName.Trim()
      if ($p.StartsWith('"')) { $p = $p.Substring(1) }
      $q = $p.IndexOf('"')
      $exe = if ($q -ge 0) { $p.Substring(0, $q) } else { ($p -split ' --')[0].Trim() }
      if ($exe -and (Test-Path $exe)) { $candidates.Add((Split-Path -Parent $exe)) }
    }
  } catch { }
  $candidates.Add('C:\Program Files\Sunshine')
  $candidates.Add('C:\Program Files (x86)\Sunshine')
  $candidates.Add((Join-Path $env:ProgramData 'Sunshine'))
  $candidates.Add((Join-Path $env:LOCALAPPDATA 'Sunshine'))
  foreach ($c in $candidates) { if ($c -and (Test-Path (Join-Path $c 'config\apps.json'))) { return $c } }
  foreach ($c in $candidates) { if ($c -and (Test-Path (Join-Path $c 'Sunshine.exe'))) { return $c } }
  return $null
}

function Read-AppsJson([string]$path) {
  $raw = [System.IO.File]::ReadAllText($path)
  if ($raw.Trim().Length -eq 0) {
    return @{ ok = $false; raw = $raw; obj = $null; error = 'the file is empty' }
  }
  try {
    $obj = $raw | ConvertFrom-Json
    if ($null -eq $obj) {
      return @{ ok = $false; raw = $raw; obj = $null; error = 'empty or null JSON document' }
    }
    return @{ ok = $true; raw = $raw; obj = $obj; error = $null }
  } catch {
    return @{ ok = $false; raw = $raw; obj = $null; error = $_.Exception.Message }
  }
}

function Test-Utf8Bom([string]$path) {
  $fs = [System.IO.File]::OpenRead($path)
  try {
    $b = New-Object byte[] 3
    $n = $fs.Read($b, 0, 3)
    return ($n -eq 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
  } finally { $fs.Dispose() }
}

function Has-TopKey($obj, [string]$name) {
  if ($null -eq $obj) { return $false }
  return ($obj.PSObject.Properties.Name -contains $name)
}

function Get-ConfPort([string]$configDir) {
  $port = 47989
  $confPath = Join-Path $configDir 'sunshine.conf'
  if (Test-Path $confPath) {
    $m = Select-String -Path $confPath -Pattern '^\s*port\s*=\s*(\d+)' | Select-Object -Last 1
    if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
  }
  return $port
}

function Write-Utf8NoBom([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

# ------------------------------- main ---------------------------------------
Write-Host ""
Write-Host "=== Sunshine app-list repair (NO APPS fix) ===" -ForegroundColor White

if (-not $ConfigDir) {
  $base = Get-SunshineBase
  if (-not $base) { Write-Err2 "Sunshine install not found. Pass -ConfigDir <path to the config folder>."; exit 2 }
  $ConfigDir = Join-Path $base 'config'
} else {
  $base = Split-Path -Parent $ConfigDir
}
$appsPath = Join-Path $ConfigDir 'apps.json'
Write-Info "config dir : $ConfigDir"
Write-Info "apps.json  : $appsPath"

if (-not (Test-Path $appsPath)) {
  Write-Warn2 "apps.json does not exist; Sunshine seeds it from assets\apps.json on next start (usually fine)."
  exit 1
}

$exePath = Join-Path $base 'Sunshine.exe'
if (Test-Path $exePath) {
  Write-Info "host build : $((Get-Item $exePath).VersionInfo.FileVersion)"
}

$hasBom = Test-Utf8Bom $appsPath
$parsed = Read-AppsJson $appsPath
$isEmpty = ($parsed.raw.Trim().Length -eq 0)
$obj = $parsed.obj
$appCount = 0
$hasEnv = $false

if ($parsed.ok) {
  if (Has-TopKey $obj 'apps') { $appCount = @($obj.apps).Count }
  $hasEnv = Has-TopKey $obj 'env'
  Write-Info "top-level keys : $(@($obj.PSObject.Properties.Name) -join ', ')"
  Write-Info "env node       : $(if ($hasEnv) { 'present' } else { 'MISSING  <-- usual cause of NO APPS' })"
  Write-Info "apps           : $appCount"
  if ($appCount -gt 0) {
    $names = @()
    foreach ($a in @($obj.apps)) { if ($a.name) { $names += [string]$a.name } }
    if ($names.Count -gt 0) { Write-Info ("app names      : " + ($names -join ' | ')) }
  }
} else {
  Write-Err2 "apps.json cannot be parsed: $($parsed.error)"
  if ($isEmpty) { Write-Warn2 "The file is empty." }
  else { Write-Warn2 "Look at $ConfigDir\sunshine.log for the parser's own message (e.g. 'No such node (...)' or 'expected value')." }
}
if ($hasBom) { Write-Warn2 "UTF-8 BOM detected at the start of apps.json (several JSON parsers reject it)." }

$rebuild = ((-not $parsed.ok) -and (-not $isEmpty) -and $ForceRebuild)
$needsFix = $hasBom -or (-not $parsed.ok) -or (-not $hasEnv) -or ($appCount -eq 0 -and $RestoreBuiltIns)

if (-not $needsFix) {
  Write-Ok "apps.json looks structurally fine (env present, $appCount app(s))."
  Write-Info "If Moonlight still shows NO APPS: open $ConfigDir\sunshine.log and share the parse error line."
  exit 0
}
if (-not $Apply) {
  Write-Warn2 "This apps.json needs repair. Re-run with -Apply (a timestamped backup is created first)."
  if ($isEmpty -and -not $RestoreBuiltIns) { Write-Warn2 "For an empty file also add -RestoreBuiltIns to seed the bundled app list." }
  exit 4
}
if ((-not $parsed.ok) -and (-not $isEmpty) -and (-not $ForceRebuild)) {
  Write-Err2 "apps.json is malformed in a way this script cannot repair safely (no automatic write was made)."
  Write-Warn2 "Read the parser message in $ConfigDir\sunshine.log, fix that part by hand, or re-run with -ForceRebuild to rebuild the file from assets\apps.json (custom apps are lost, a backup is kept)."
  exit 3
}

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Warn2 "Not elevated: writing under Program Files or restarting the service may fail."
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "$appsPath.bak-$stamp"
Copy-Item -LiteralPath $appsPath -Destination $backup -Force
Write-Ok "backup: $backup"

$tpl = Join-Path $base 'assets\apps.json'

if ($isEmpty -or $rebuild) {
  if (Test-Path $tpl) {
    $tplObj = (Get-Content $tpl -Raw | ConvertFrom-Json)
    if (-not (Has-TopKey $tplObj 'env')) { $tplObj | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) -Force }
    Write-Utf8NoBom $appsPath ($tplObj | ConvertTo-Json -Depth 40)
    Write-Ok "apps.json rebuilt from assets\apps.json ($(@($tplObj.apps).Count) built-in apps)"
  } else {
    Write-Utf8NoBom $appsPath "{`r`n  `"env`": {},`r`n  `"apps`": []`r`n}"
    Write-Ok "apps.json rebuilt with an empty list; add apps in the panel afterwards."
  }
  $parsed = Read-AppsJson $appsPath
  $obj = $parsed.obj
  if ($parsed.ok) { $appCount = @($obj.apps).Count; $hasEnv = Has-TopKey $obj 'env' }
  $hasBom = $false
}

if ($hasBom) {
  Write-Utf8NoBom $appsPath $parsed.raw
  Write-Ok "removed the UTF-8 BOM"
  $hasBom = $false
}

if (-not $hasEnv -and $parsed.ok) {
  $repl = '$1' + "`r`n  `"env`": {},"
  $newRaw = [regex]::Replace($parsed.raw, '^(\s*\{)', $repl, 1)
  $ok = $false
  try {
    $test = $newRaw | ConvertFrom-Json
    $ok = Has-TopKey $test 'env'
  } catch { $ok = $false }
  if (-not $ok) {
    $obj | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) -Force
    $newRaw = ($obj | ConvertTo-Json -Depth 40)
    Write-Warn2 "Minimal text insert did not validate; rewrote apps.json through the JSON object model."
  }
  Write-Utf8NoBom $appsPath $newRaw
  Write-Ok 'added the missing top-level "env": {} node'
}

if ($RestoreBuiltIns -and $appCount -eq 0 -and $parsed.ok) {
  if (Test-Path $tpl) {
    $cur = Read-AppsJson $appsPath
    $tplObj = (Get-Content $tpl -Raw | ConvertFrom-Json)
    $cur.obj | Add-Member -NotePropertyName apps -NotePropertyValue @($tplObj.apps) -Force
    if (-not (Has-TopKey $cur.obj 'env')) { $cur.obj | Add-Member -NotePropertyName env -NotePropertyValue ([pscustomobject]@{}) -Force }
    Write-Utf8NoBom $appsPath ($cur.obj | ConvertTo-Json -Depth 40)
    Write-Ok "restored built-in apps from assets\apps.json ($(@($tplObj.apps).Count) entries)"
  } else {
    Write-Warn2 "assets\apps.json not found; use the panel's 'restore built-in apps' action instead."
  }
}

if (-not $NoRestart) {
  if (-not $Yes) {
    $ans = Read-Host "Restart SunshineService now? [y/N]"
    if ($ans -notmatch '^(y|yes)$') {
      Write-Warn2 "Skipped the service restart. Restart SunshineService yourself, then reopen the host in Moonlight."
      exit 0
    }
  }
  try {
    Restart-Service -Name 'SunshineService' -Force
    Write-Ok "SunshineService restarted"
    Start-Sleep -Seconds 6
  } catch {
    Write-Err2 "Restart-Service failed: $($_.Exception.Message)"
    exit 5
  }
}

# Verify through the local serverinfo: a loaded app list yields a non-empty <appListTag>
$port = Get-ConfPort $ConfigDir
try {
  $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$port/serverinfo?uniqueid=0123456789ABCDEF&uuid=11111111111111111111111111111111&clientname=repair" -UseBasicParsing -TimeoutSec 15
  $txt = [System.Text.Encoding]::UTF8.GetString($resp.Content)
  if ($txt -match '<appListTag>(.*?)</appListTag>') {
    if ($Matches[1]) { Write-Ok "serverinfo appListTag = $($Matches[1])  -> app list loaded OK" }
    else { Write-Warn2 "appListTag is still empty. Check $ConfigDir\sunshine.log for the parse error line." }
  } else {
    Write-Info "serverinfo answered (this build has no appListTag field)."
  }
} catch {
  Write-Warn2 "Could not query local serverinfo on port ${port}: $($_.Exception.Message)"
}

Write-Host ""
Write-Info "Next: in Moonlight reopen the host / refresh the app list (or restart the client)."
Write-Info "Log : $ConfigDir\sunshine.log"
