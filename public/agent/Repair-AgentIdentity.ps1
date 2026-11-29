$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Repair-AgentIdentity.ps1'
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
$stamp = Get-Date -Format 'yyyyMMddTHHmmss'

Write-Host '=== Repairing Agent identity ownership ===' -ForegroundColor Cyan
Write-Host 'The Agent runs as LocalSystem, so the identity directory must be owned by SYSTEM.'
Write-Host "Identity: $identityDir"

Stop-Service -Name $serviceName -Force -ErrorAction SilentlyContinue

if (Test-Path -LiteralPath $identityDir) {
    Write-Host 'Taking ownership of the legacy identity directory...'
    & takeown.exe /f $identityDir /r /d y 2>&1 | Select-Object -Last 3
    & icacls.exe $identityDir /setowner "*S-1-5-18" /T /C /Q 2>&1 | Select-Object -Last 5
    & icacls.exe $identityDir /grant:r "*S-1-5-18:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F" 2>&1 | Select-Object -Last 3
    $identityAcl = Get-Acl -LiteralPath $identityDir
    Write-Host ("Identity owner now: " + $identityAcl.Owner)
}

Write-Host 'Starting Agent (existing enrollment ticket is preserved)...'
Set-Service -Name $serviceName -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service -Name $serviceName -ErrorAction SilentlyContinue
Start-Sleep -Seconds 12
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
Write-Host ("Service status: " + $service.Status)

if ($service.Status -ne 'Running') {
    Write-Host 'Agent still stopped; moving the unusable legacy identity aside and retrying with a fresh identity...' -ForegroundColor Yellow
    if (Test-Path -LiteralPath $identityDir) {
        $backup = "$identityDir.pre-repair-$stamp"
        Move-Item -LiteralPath $identityDir -Destination $backup -Force -ErrorAction SilentlyContinue
        Write-Host "Old identity kept at: $backup"
    }
    Start-Service -Name $serviceName -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 15
    $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
    Write-Host ("Service status after fresh identity: " + $service.Status)
}

if (Test-Path -LiteralPath $receiptPath) {
    Write-Host 'Enrollment receipt is present.' -ForegroundColor Green
} else {
    Write-Host 'Enrollment receipt not present yet; waiting up to 45 seconds...'
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Seconds 3
        if (Test-Path -LiteralPath $receiptPath) { break }
        if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') { break }
    }
    if (Test-Path -LiteralPath $receiptPath) { Write-Host 'Enrollment receipt is present.' -ForegroundColor Green }
}

Write-Host ''
Write-Host '=== FINAL STATE ===' -ForegroundColor Cyan
Get-Service -Name $serviceName, 'SunshineService' -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType | Format-Table -AutoSize
Write-Host ("Ticket present: " + (Test-Path -LiteralPath $ticketPath))
Write-Host ("Receipt present: " + (Test-Path -LiteralPath $receiptPath))

if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') {
    Write-Host 'Latest Agent / .NET Runtime events:' -ForegroundColor Yellow
    Get-WinEvent -LogName Application -MaxEvents 120 -ErrorAction SilentlyContinue |
        Where-Object { $_.ProviderName -in @('Application Error', '.NET Runtime') -and $_.Message -match 'KamenRaider|Agent.exe' } |
        Select-Object -First 4 TimeCreated, ProviderName, Id, Message | Format-List
    Write-Host 'Send a screenshot of this window so the next cause can be fixed.' -ForegroundColor Yellow
} else {
    Write-Host 'Agent is running. Wait ~30 seconds, approve the machine in /admin/machines if it is pending, then test.' -ForegroundColor Green
}
