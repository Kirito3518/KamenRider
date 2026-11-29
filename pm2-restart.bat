@echo off
rem Restart both apps (use after a git pull / rebuild).
call pm2 restart all
call pm2 status
pause
