<#
.SYNOPSIS
  Keeps the Mother Controller and Web services running across boots and restarts.

.DESCRIPTION
  -Mode boot  : runs at startup. Waits for the Controller (starting its scheduled task when
                it is not running), acknowledges the normal startup restore quarantine with the
                reviewed Acknowledge-ControllerRestart helper (verified backup first), then starts
                the Web scheduled task when port 3000 is not answering.
  -Mode guard : runs every few minutes. When the Controller is healthy it invokes the same
                acknowledge helper, which is a no-op unless a plain startup quarantine is active.
                It never starts or stops services, so maintenance and deployments are not disturbed.
#>
[CmdletBinding()]
param(
    [ValidateSet('boot', 'guard')]
    [string]$Mode = 'guard'
)
$ErrorActionPreference = 'Continue'
$repo = 'C:\Users\PC\Desktop\KamenRider'
$logDir = 'C:\ProgramData\KamenRaider\logs'
$log = Join-Path $logDir 'service-guard.log'

function Write-GuardLog([string]$Message) {
    try {
        $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] [' + $Mode + '] ' + $Message
        Add-Content -LiteralPath $log -Value $line -Encoding UTF8
        if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt 5MB)) {
            Move-Item -LiteralPath $log -Destination ($log + '.1') -Force
        }
    } catch { }
}

try {
    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
} catch { }

$map = @{}
try {
    Get-Content -LiteralPath (Join-Path $repo '.env.local') -ErrorAction Stop | ForEach-Object {
        if ($_ -match '^\s*([A-Za-z0-9_]+)\s*=(.*)$') { $map[$Matches[1]] = $Matches[2].Trim() }
    }
} catch {
    Write-GuardLog ('cannot read .env.local: ' + $_.Exception.Message)
    exit 1
}
$cred = $map['CONTROLLER_SERVICE_CREDENTIAL']

function Test-Controller {
    try {
        $r = Invoke-WebRequest 'http://127.0.0.1:5081/internal/health' -Headers @{ 'X-Service-Credential' = $cred } -UseBasicParsing -TimeoutSec 5
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

function Test-Web {
    try {
        $r = Invoke-WebRequest 'http://127.0.0.1:3000/login' -UseBasicParsing -TimeoutSec 5
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

function Get-TaskState([string]$Name) {
    try { return [string](Get-ScheduledTask -TaskName $Name -ErrorAction Stop).State } catch { return 'Missing' }
}

function Invoke-Acknowledge([string]$Context) {
    $ack = Join-Path $repo 'scripts\agent\dev\Acknowledge-ControllerRestart.ps1'
    if (-not (Test-Path -LiteralPath $ack)) {
        Write-GuardLog ('acknowledge helper missing: ' + $ack)
        return
    }
    $out = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ack -RepoRoot $repo 2>&1 | Out-String)
    $code = $LASTEXITCODE
    $flat = ($out -replace '\s+', ' ').Trim()
    if ($code -ne 0) {
        Write-GuardLog ('acknowledge (' + $Context + ') failed exit=' + $code + ' :: ' + $flat)
        return
    }
    if ($flat -match 'Quarantine cleared|Writing a verified online backup') {
        Write-GuardLog ('acknowledge (' + $Context + ') :: ' + $flat)
    }
}

if ($Mode -eq 'boot') {
    Write-GuardLog 'boot guard starting'
    Start-Sleep -Seconds 10

    if (-not (Test-Controller)) {
        $state = Get-TaskState 'KamenRaider Controller'
        $starts = 0
        $lastStart = Get-Date
        if ($state -ne 'Running') {
            try {
                Start-ScheduledTask -TaskName 'KamenRaider Controller'
                $starts = 1
                $lastStart = Get-Date
                Write-GuardLog ('started Controller task (was ' + $state + ')')
            } catch {
                Write-GuardLog ('could not start Controller task: ' + $_.Exception.Message)
            }
        }
        $deadline = (Get-Date).AddSeconds(150)
        while ((Get-Date) -lt $deadline) {
            if (Test-Controller) { break }
            Start-Sleep -Seconds 2
            if ((Test-Controller) -or ((Get-TaskState 'KamenRaider Controller') -eq 'Running')) { continue }
            if ($starts -lt 2 -and ((Get-Date) - $lastStart).TotalSeconds -gt 20) {
                try {
                    Start-ScheduledTask -TaskName 'KamenRaider Controller'
                    $starts++
                    $lastStart = Get-Date
                    Write-GuardLog ('retried Controller task start (' + $starts + ')')
                } catch { Write-GuardLog ('Controller retry failed: ' + $_.Exception.Message) }
            }
        }
    }

    if (-not (Test-Controller)) {
        Write-GuardLog 'Controller not healthy after wait; skipping acknowledge and Web'
        exit 0
    }
    Write-GuardLog 'Controller healthy'
    Invoke-Acknowledge 'boot'

    if (-not (Test-Web)) {
        $state = Get-TaskState 'KamenRaider Web'
        if ($state -ne 'Running') {
            try {
                Start-ScheduledTask -TaskName 'KamenRaider Web'
                Write-GuardLog ('started Web task (was ' + $state + ')')
            } catch {
                Write-GuardLog ('could not start Web task: ' + $_.Exception.Message)
            }
        }
        $deadline = (Get-Date).AddSeconds(150)
        while ((Get-Date) -lt $deadline) {
            if (Test-Web) { break }
            Start-Sleep -Seconds 2
        }
    }
    if (Test-Web) { Write-GuardLog 'Web healthy' } else { Write-GuardLog 'Web not healthy after wait' }
    Write-GuardLog 'boot guard done'
    exit 0
}

# guard mode: heal a plain startup quarantine after an unexpected Controller restart, never touch
# service state so deploys/maintenance that intentionally stop a service are left alone.
if (-not (Test-Controller)) { exit 0 }
Invoke-Acknowledge 'guard'
exit 0
