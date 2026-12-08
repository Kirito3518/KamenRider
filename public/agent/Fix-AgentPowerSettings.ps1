$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Fix-AgentPowerSettings.ps1'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Elevation required; opening an elevated PowerShell window...' -ForegroundColor Yellow
    $command = "irm '$selfUrl' | iex"
    Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $command) | Out-Null
    return
}

Write-Host '=== KamenRaider: keep this rental PC reachable (disable sleep/hibernate) ===' -ForegroundColor Cyan
$powercfg = Join-Path $env:SystemRoot 'System32\powercfg.exe'
if (-not (Test-Path -LiteralPath $powercfg -PathType Leaf)) { throw 'powercfg.exe was not found.' }

& $powercfg /change standby-timeout-ac 0 2>&1 | Out-Null
& $powercfg /change hibernate-timeout-ac 0 2>&1 | Out-Null
& $powercfg /change monitor-timeout-ac 15 2>&1 | Out-Null
& $powercfg /hibernate off 2>&1 | Out-Null
# Also disable the legacy "hybrid sleep" timer for the active scheme when the setting exists.
& $powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP HYBRIDSLEEP 0 2>&1 | Out-Null
& $powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 0 2>&1 | Out-Null
& $powercfg /setactive SCHEME_CURRENT 2>&1 | Out-Null

Write-Host ''
Write-Host '=== verification ===' -ForegroundColor Cyan
$query = & $powercfg /query SCHEME_CURRENT SUB_SLEEP 2>&1
$query | Select-String -Pattern 'GUID Alias|Setting Index|Current AC Power Setting' | ForEach-Object { Write-Host ('  ' + $_.Line.Trim()) }

$agent = Get-Service -Name 'KamenRaider Agent' -ErrorAction SilentlyContinue
$vnc = Get-Service -Name 'tvnserver' -ErrorAction SilentlyContinue
Write-Host ''
Write-Host '=== services ===' -ForegroundColor Cyan
Write-Host ('  KamenRaider Agent : ' + $(if ($agent) { $agent.Status } else { 'not installed' }))
Write-Host ('  TightVNC server   : ' + $(if ($vnc) { $vnc.Status } else { 'not installed' }))
Write-Host ''
Write-Host 'Done. This PC no longer sleeps or hibernates on AC power, so the Admin can open the screen and the heartbeat stays fresh.' -ForegroundColor Green
