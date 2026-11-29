@echo off
rem ============================================================
rem  KamanRiderPlay - one-time PM2 setup.
rem  Installs pm2, builds the web bundle, publishes the Controller,
rem  starts both apps and saves the PM2 process list.
rem  Stop the dev server before running this (same build folder).
rem ============================================================
cd /d "%~dp0"

where pm2 >nul 2>nul
if errorlevel 1 (
  echo [pm2] not found - installing globally with npm...
  call npm install -g pm2
  if errorlevel 1 (
    echo [pm2] install failed.
    pause
    exit /b 1
  )
)

if not exist "node_modules" (
  echo [web] pnpm install...
  call pnpm install --frozen-lockfile
  if errorlevel 1 (
    echo [web] install failed.
    pause
    exit /b 1
  )
)

echo [web] build...
call pnpm build
if errorlevel 1 (
  echo [web] build failed.
  pause
  exit /b 1
)

echo [controller] publish...
dotnet publish services/Controller/Controller.csproj -c Release -o services/Controller/bin/pm2
if errorlevel 1 (
  echo [controller] publish failed.
  pause
  exit /b 1
)

echo [pm2] start...
call pm2 start ecosystem.config.cjs
call pm2 save
if errorlevel 1 (
  echo [pm2] start failed.
  pause
  exit /b 1
)

rem Auto-start web + controller after a reboot (runs at user logon).
rem Re-running this setup is safe: the module and saved list are refreshed.
echo [pm2] enable reboot autostart (pm2-windows-startup)...
call pm2 install pm2-windows-startup
call pm2 save

call pm2 status
echo.
echo Done.
echo   - After a reboot the web + controller start automatically at logon.
echo   - Check anytime with pm2-status.bat / pm2 logs.
echo   - If .env.local changes: pm2 delete all ^&^& pm2-setup.bat (or pm2 restart all --update-env)
pause
