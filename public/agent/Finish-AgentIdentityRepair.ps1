$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Finish-AgentIdentityRepair.ps1'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Elevation required; opening an elevated PowerShell window...' -ForegroundColor Yellow
    $command = "irm '$selfUrl' | iex"
    Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $command) | Out-Null
    return
}

$serviceName = 'KamenRaider Agent'
$dataDir = 'C:\ProgramData\KamenRaider\Agent'
$identityDir = Join-Path $dataDir 'identity'
$ticketPath = Join-Path $dataDir 'enrollment-ticket.txt'
$receiptPath = Join-Path $dataDir 'enrollment-receipt.json'
$startedAt = Get-Date
$stamp = Get-Date -Format 'yyyyMMddTHHmmss'

Write-Host '=== Finishing Agent identity repair ===' -ForegroundColor Cyan
Write-Host '1) Stop SCM auto-restart so the next start attempt is clean.'
& sc.exe failure $serviceName actions= "" reset= 0 2>&1 | Select-Object -Last 2
Stop-Service -Name $serviceName -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 20; $i++) {
    if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -eq 'Stopped') { break }
    Start-Sleep -Seconds 1
}
Write-Host ("2) Service status before identity reset: " + (Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status)

if (Test-Path -LiteralPath $identityDir) {
    $backup = "$identityDir.pre-repair-$stamp"
    Write-Host "3) Moving the unusable identity aside to: $backup"
    & takeown.exe /f $identityDir /r /d y 2>&1 | Select-Object -Last 2
    Move-Item -LiteralPath $identityDir -Destination $backup -Force -ErrorAction SilentlyContinue
} else {
    Write-Host '3) No identity directory present; a fresh identity will be created by the service.'
}

Write-Host '4) Starting Agent so it creates a fresh SYSTEM-owned identity...'
$startOutput = & sc.exe start $serviceName 2>&1
$startOutput | Select-Object -Last 6
Start-Sleep -Seconds 15
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
Write-Host ("Service status: " + $service.Status)

if ($service.Status -eq 'Running' -and (Test-Path -LiteralPath $ticketPath)) {
    Write-Host '5) Waiting for enrollment receipt...'
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 3
        if (Test-Path -LiteralPath $receiptPath) { break }
        if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') { break }
    }
}

Write-Host ''
Write-Host '=== FINAL STATE ===' -ForegroundColor Cyan
Get-Service -Name $serviceName, 'SunshineService' -ErrorAction SilentlyContinue |
    Select-Object Name, Status, StartType | Format-Table -AutoSize
Write-Host ("Ticket present: " + (Test-Path -LiteralPath $ticketPath))
Write-Host ("Receipt present: " + (Test-Path -LiteralPath $receiptPath))
if (Test-Path -LiteralPath $identityDir) {
    $acl = Get-Acl -LiteralPath $identityDir
    Write-Host ("New identity owner: " + $acl.Owner)
} else {
    Write-Host 'Identity directory was not created.'
}

if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') {
    Write-Host ''
    Write-Host 'Latest events after this repair started:' -ForegroundColor Yellow
    Get-WinEvent -LogName Application -MaxEvents 60 -ErrorAction SilentlyContinue |
        Where-Object { $_.TimeCreated -ge $startedAt -and $_.ProviderName -in @('Application Error', '.NET Runtime', 'Agent') } |
        Select-Object -First 5 TimeCreated, ProviderName, Id, Message | Format-List
    Write-Host 'Send a screenshot of this output.' -ForegroundColor Yellow
} else {
    Write-Host 'Agent is running with a fresh identity. Wait ~30 seconds, then check /admin/machines (it may be pending approval).' -ForegroundColor Green
}
