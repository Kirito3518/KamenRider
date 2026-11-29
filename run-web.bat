@echo off
rem ============================================================
rem  KamanRiderPlay - Web (development mode)
rem  Double-click or run from a terminal. Ctrl+C to stop.
rem ============================================================
cd /d "%~dp0"

if not exist "node_modules" (
  echo [web] node_modules not found - running pnpm install...
  call pnpm install --frozen-lockfile
  if errorlevel 1 (
    echo [web] install failed.
    pause
    exit /b 1
  )
)

echo [web] starting dev server at http://localhost:3000
call pnpm dev
pause
