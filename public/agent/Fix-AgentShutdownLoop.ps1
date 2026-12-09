$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Fix-AgentShutdownLoop.ps1'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Elevation required; opening an elevated PowerShell window...' -ForegroundColor Yellow
    $command = "irm '$selfUrl' | iex"
    Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $command) | Out-Null
    return
}

Write-Host '=== KamenRaider: repair the self-shutdown loop ===' -ForegroundColor Cyan
Write-Host 'Cause: the Agent powers the PC off when a lease ends/expires. With Fast Startup or'
Write-Host 'hibernate Windows keeps the same BootId, so a leftover expired lease was enforced again'
Write-Host 'on every power-on and the machine shut itself down after reaching the desktop.'
Write-Host ''

$serviceName = 'KamenRaider Agent'
$dataDir = Join-Path $env:ProgramData 'KamenRaider\Agent'
$leasePath = Join-Path $dataDir 'lease.json'
$intentPath = Join-Path $dataDir 'shutdown-intent.json'

Write-Host '1) Stopping the Agent service...'
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($service) {
    try { Stop-Service -Name $serviceName -Force -ErrorAction Stop } catch { Write-Host ('   stop failed: ' + $_.Exception.Message) -ForegroundColor Yellow }
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
        if (-not $service -or $service.Status -eq 'Stopped') { break }
    }
    Write-Host ('   service: ' + $(if ($service) { $service.Status } else { 'not installed' }))
} else {
    Write-Host '   service not installed (nothing to stop)'
}

Write-Host '2) Removing the stale local lease and shutdown marker...'
foreach ($path in @($leasePath, $intentPath)) {
    if (Test-Path -LiteralPath $path) {
        try { Remove-Item -LiteralPath $path -Force -ErrorAction Stop; Write-Host ('   removed ' + $path) }
        catch {
            & icacls.exe $path '/grant' '*S-1-5-32-544:F' 2>&1 | Out-Null
            Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
            Write-Host ('   removed (after ACL fix) ' + $path + $(if (Test-Path -LiteralPath $path) { ' FAILED' } else { '' }))
        }
    } else {
        Write-Host ('   not present: ' + $path)
    }
}

Write-Host '3) Disabling Fast Startup / hibernation and sleep on AC power...'
$powercfg = Join-Path $env:SystemRoot 'System32\powercfg.exe'
& $powercfg /hibernate off 2>&1 | Out-Null
& $powercfg /change standby-timeout-ac 0 2>&1 | Out-Null
& $powercfg /change hibernate-timeout-ac 0 2>&1 | Out-Null
& $powercfg /change monitor-timeout-ac 15 2>&1 | Out-Null
& $powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 0 2>&1 | Out-Null
& $powercfg /setactive SCHEME_CURRENT 2>&1 | Out-Null
try {
    Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name HiberbootEnabled -Value 0 -Type DWord -ErrorAction Stop
    Write-Host '   HiberbootEnabled=0 (Fast Startup off)'
} catch {
    Write-Host ('   HiberbootEnabled could not be set: ' + $_.Exception.Message) -ForegroundColor Yellow
}

Write-Host '4) Starting the Agent service...'
if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
    try { Start-Service -Name $serviceName -ErrorAction Stop } catch { Write-Host ('   start failed: ' + $_.Exception.Message) -ForegroundColor Yellow }
    Start-Sleep -Seconds 3
    Get-Service -Name $serviceName | Select-Object Name, Status, StartType | Format-Table -AutoSize
} else {
    Write-Host '   Agent service is not installed; install it with the admin install command.' -ForegroundColor Yellow
}

Write-Host ''
Write-Host '=== verification ===' -ForegroundColor Cyan
Write-Host ('   lease.json present : ' + (Test-Path -LiteralPath $leasePath))
Write-Host ('   shutdown intent    : ' + (Test-Path -LiteralPath $intentPath))
$power = Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name HiberbootEnabled -ErrorAction SilentlyContinue
Write-Host ('   Fast Startup (HiberbootEnabled): ' + $(if ($power) { $power.HiberbootEnabled } else { 'unknown' }))
Write-Host ''
Write-Host 'Done. The machine will not shut itself down before the desktop comes up again.' -ForegroundColor Green
Write-Host 'After this, start/rent the PC normally; the next Agent package fixes the root cause in code.'
