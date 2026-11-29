@echo off
rem ============================================================
rem  KamanRiderPlay - Controller (development machine)
rem  Reads the CONTROLLER_* values from .env.local and maps them
rem  to the Controller option names, then runs `dotnet run`.
rem  Ctrl+C to stop.
rem ============================================================
cd /d "%~dp0"

if not exist ".env.local" (
  echo [controller] .env.local not found - create it first.
  pause
  exit /b 1
)

rem Load every KEY=VALUE line from .env.local into this session.
for /f "usebackq tokens=1,* delims==" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "(Get-Content .env.local) | Where-Object { $_ -match '^[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object { $i = $_.IndexOf('='); $_.Substring(0, $i).Trim() + '=' + $_.Substring($i + 1).Trim() }"`) do set "%%A=%%B"

rem Map web-facing names to the Controller's own option names.
set "InternalUrl=%CONTROLLER_INTERNAL_URL%"
set "AgentUrl=%CONTROLLER_AGENT_URL%"
set "DatabasePath=%CONTROLLER_DATABASE_PATH%"
set "ServiceCredential=%CONTROLLER_SERVICE_CREDENTIAL%"
set "PublicIpEndpoint=%CONTROLLER_PUBLIC_IP_ENDPOINT%"
set "SunshineCredentialKey=%CONTROLLER_SUNSHINE_CREDENTIAL_KEY%"
set "WakeInterfaceAddress=%CONTROLLER_WAKE_INTERFACE_ADDRESS%"
set "WakeBroadcastAddress=%CONTROLLER_WAKE_BROADCAST_ADDRESS%"
set "ASPNETCORE_ENVIRONMENT=Development"
set "DOTNET_ENVIRONMENT=Development"

echo [controller] InternalUrl = %InternalUrl%
echo [controller] AgentUrl    = %AgentUrl%
echo [controller] Database    = %DatabasePath%

dotnet run --project services\Controller -c Release
pause
