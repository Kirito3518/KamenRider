@echo off
rem Start (or reload) both apps and save the PM2 list.
cd /d "%~dp0"
call pm2 start ecosystem.config.cjs
call pm2 save
call pm2 status
pause
