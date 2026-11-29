$ErrorActionPreference = 'Continue'
$selfUrl = 'https://kamanriderplay.com/agent/Diagnose-Agent.ps1'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host 'Elevation required; opening an elevated PowerShell window...' -ForegroundColor Yellow
    $command = "irm '$selfUrl' | iex"
    Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $command) | Out-Null
    return
}

$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
$report = Join-Path 'C:\ProgramData\KamenRaider' ("agent-diagnose-$stamp.txt")
Write-Host "Writing diagnostic report to $report" -ForegroundColor Cyan
try { Start-Transcript -Path $report -Force | Out-Null } catch { }

$serviceName = 'KamenRaider Agent'
$installDir = 'C:\Program Files\KamenRaider\Agent'
$dataDir = 'C:\ProgramData\KamenRaider\Agent'

function Write-Section([string]$Title) {
    Write-Host ''
    Write-Host ('===== ' + $Title + ' =====') -ForegroundColor Cyan
}

Write-Section 'HOST'
[pscustomobject]@{
    ComputerName = $env:COMPUTERNAME
    User = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    OS = (Get-CimInstance Win32_OperatingSystem).Caption
    Version = (Get-CimInstance Win32_OperatingSystem).Version
    Uptime = ((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToString()
    TimeUtc = (Get-Date).ToUniversalTime().ToString('o')
} | Format-List

Write-Section 'SERVICE'
Get-Service -Name $serviceName, 'SunshineService' -ErrorAction SilentlyContinue |
    Select-Object Name, Status, StartType | Format-Table -AutoSize
& sc.exe qc $serviceName 2>&1
& sc.exe queryex $serviceName 2>&1

Write-Section 'START ATTEMPT'
if ((Get-Service -Name $serviceName -ErrorAction SilentlyContinue).Status -ne 'Running') {
    & sc.exe start $serviceName 2>&1
    Start-Sleep -Seconds 10
    Get-Service -Name $serviceName -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType | Format-Table -AutoSize
    & sc.exe queryex $serviceName 2>&1
} else {
    Write-Host 'Service is already running; skipping start attempt.'
}

Write-Section 'AGENT EVENT PROVIDER'
try {
    Get-WinEvent -ProviderName 'Agent' -MaxEvents 15 -ErrorAction Stop |
        Select-Object TimeCreated, Id, LevelDisplayName, Message |
        Format-List
} catch {
    Write-Host "No Agent event provider / source: $($_.Exception.Message)"
}

Write-Section 'APPLICATION EVENTS (last 45 min)'
$appEvents = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-45) } -ErrorAction SilentlyContinue
$appEvents |
    Where-Object { $_.ProviderName -in @('Application Error', '.NET Runtime', 'Windows Error Reporting', 'Agent') -or $_.Message -match 'KamenRaider|Agent' } |
    Select-Object -First 12 TimeCreated, ProviderName, Id, LevelDisplayName, Message |
    Format-List

Write-Section 'SYSTEM SERVICE CONTROL EVENTS (last 45 min)'
Get-WinEvent -FilterHashtable @{ LogName = 'System'; StartTime = (Get-Date).AddMinutes(-45) } -ErrorAction SilentlyContinue |
    Where-Object { $_.ProviderName -eq 'Service Control Manager' -and $_.Message -match 'KamenRaider|Agent|Sunshine' } |
    Select-Object -First 12 TimeCreated, Id, LevelDisplayName, Message |
    Format-List

Write-Section 'PRODUCT FILES'
foreach ($path in @($installDir, $dataDir)) {
    Write-Host "--- $path"
    if (Test-Path -LiteralPath $path) {
        Get-ChildItem -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue |
            Select-Object FullName, Length, LastWriteTime |
            Format-Table -AutoSize
    } else {
        Write-Host 'missing'
    }
}

Write-Section 'AGT CONFIGURATION'
$configPath = Join-Path $installDir 'appsettings.json'
if (Test-Path -LiteralPath $configPath) { Get-Content -LiteralPath $configPath -Raw } else { Write-Host 'missing appsettings.json' }

Write-Section 'ACL SUMMARY'
foreach ($path in @($dataDir, (Join-Path $dataDir 'identity'), (Join-Path $dataDir 'sunshine'), 'C:\ProgramData\KamenRaider Agent')) {
    Write-Host "--- $path"
    if (Test-Path -LiteralPath $path) {
        $acl = Get-Acl -LiteralPath $path
        Write-Host ("Owner=" + $acl.Owner + " Protected=" + $acl.AreAccessRulesProtected)
        $acl.Access | Select-Object IdentityReference, FileSystemRights, AccessControlType, IsInherited | Format-Table -AutoSize
    } else {
        Write-Host 'missing'
    }
}

Write-Section 'NETWORK ADAPTERS'
Get-NetAdapter -ErrorAction SilentlyContinue | Select-Object Name, Status, InterfaceGuid, MacAddress | Format-Table -AutoSize
Get-NetIPConfiguration -ErrorAction SilentlyContinue | Select-Object InterfaceAlias, IPv4Address, IPv4DefaultGateway | Format-List

Write-Section 'CONTROLLER TLS'
$thumbprint = 'B0244BCD3FD02A4F0260E433C34A26BE3B5BA482'
$rootCert = Get-ChildItem Cert:\LocalMachine\Root -ErrorAction SilentlyContinue | Where-Object Thumbprint -eq $thumbprint
if ($rootCert) { Write-Host "Root certificate present: $($rootCert.Thumbprint)" } else { Write-Host 'Root certificate MISSING from LocalMachine\Root' }
& curl.exe -s -S -o NUL -w "curl_https_7443_status=%{http_code}`n" --max-time 15 https://192.168.1.100:7443/ 2>&1 | Select-Object -First 5
& curl.exe -k -s -S -o NUL -w "curl_https_7443_insecure_status=%{http_code}`n" --max-time 15 https://192.168.1.100:7443/ 2>&1 | Select-Object -First 5

Write-Section 'ENROLLMENT ARTIFACTS'
foreach ($file in @('enrollment-receipt.json', 'enrollment-ticket.txt')) {
    $p = Join-Path $dataDir $file
    if (Test-Path -LiteralPath $p) { Write-Host "$file present" } else { Write-Host "$file missing" }
}

try { Stop-Transcript | Out-Null } catch { }
Write-Host ''
Write-Host "Report saved to: $report" -ForegroundColor Green
Write-Host 'Send a screenshot of the service / event / ACL sections.' -ForegroundColor Green
