@echo off
rem Stop both apps (process list is kept; start again with pm2-start.bat).
call pm2 stop all
call pm2 status
pause
