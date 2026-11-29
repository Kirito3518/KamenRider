@echo off
rem ============================================================
rem  KamanRiderPlay - Web (production mode)
rem  Installs deps / builds when missing, then runs server.mjs
rem  (Next.js production + VNC gateway proxy) on port 3000.
rem  Stop the dev server before using this (same build folder).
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

if not exist ".next-local\BUILD_ID" (
  echo [web] production build missing - running pnpm build...
  call pnpm build
  if errorlevel 1 (
    echo [web] build failed.
    pause
    exit /b 1
  )
)

set "NODE_ENV=production"
echo [web] starting production server at http://localhost:3000
node server.mjs
pause
