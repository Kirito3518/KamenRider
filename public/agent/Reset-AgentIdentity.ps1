$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Reset-AgentIdentity.ps1'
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

Write-Host '=== Reset Agent identity (force a fresh SYSTEM identity) ===' -ForegroundColor Cyan

# Stop the service and any crash-loop process.
& sc.exe config $serviceName start= demand 2>&1 | Select-Object -Last 2
Stop-Service -Name $serviceName -Force -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 20; $i++) {
    if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -eq 'Stopped') { break }
    Start-Sleep -Seconds 1
}
Get-Process -Name Agent -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

Write-Host ('Service status: ' + (Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status)

# Move or delete every previous identity directory. Verify the path is gone before starting.
if (Test-Path -LiteralPath $identityDir) {
    & takeown.exe /f $identityDir /r /d y 2>&1 | Select-Object -Last 2
    & icacls.exe $identityDir /grant:r "*S-1-5-18:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F" "DESKTOP-IDP792E\PC:(OI)(CI)F" 2>&1 | Select-Object -Last 2
    $backup = "$identityDir.pre-reset-$stamp"
    try {
        Move-Item -LiteralPath $identityDir -Destination $backup -Force -ErrorAction Stop
        Write-Host "Moved old identity to: $backup"
    } catch {
        Write-Host ("Move failed: " + $_.Exception.Message) -ForegroundColor Yellow
    }
}
if (Test-Path -LiteralPath $identityDir) {
    Write-Host 'Old identity path is still present; deleting it...' -ForegroundColor Yellow
    Remove-Item -LiteralPath $identityDir -Recurse -Force -ErrorAction SilentlyContinue
}
if (Test-Path -LiteralPath $identityDir) {
    Write-Host 'ERROR: could not remove the old identity directory. Send a screenshot.' -ForegroundColor Red
    return
}
Write-Host 'Old identity directory is gone.'

Write-Host 'Starting Agent so it creates a new identity as its actual service account...'
& sc.exe start $serviceName 2>&1 | Select-Object -Last 6
Start-Sleep -Seconds 15
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
Write-Host ('Service status: ' + $service.Status)

if ($service.Status -eq 'Running') {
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
    $identityInfo = Get-Item -LiteralPath $identityDir -Force
    $acl = Get-Acl -LiteralPath $identityDir
    Write-Host ("New identity owner: " + $acl.Owner)
    Write-Host ("New identity created: " + $identityInfo.CreationTime)
} else {
    Write-Host 'Identity directory was not created (Agent did not reach that code).'
}

if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') {
    Write-Host ''
    Write-Host 'Events after this reset started:' -ForegroundColor Yellow
    Get-WinEvent -LogName Application -MaxEvents 80 -ErrorAction SilentlyContinue |
        Where-Object { $_.TimeCreated -ge $startedAt -and $_.ProviderName -in @('Application Error', '.NET Runtime', 'Agent') } |
        Select-Object -First 6 TimeCreated, ProviderName, Id, Message | Format-List
    Write-Host 'Send a screenshot of this output.' -ForegroundColor Yellow
} else {
    Write-Host 'Agent is running. Wait ~30 seconds and check /admin/machines (machine may be pending approval).' -ForegroundColor Green
}
