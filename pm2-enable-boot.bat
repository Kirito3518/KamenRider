@echo off
rem Make PM2 restart its saved apps automatically after Windows boots.
rem On Windows this runs at USER LOGON (pm2-windows-startup module).
rem For a headless machine also enable Windows auto-logon (netplwiz).
call pm2 install pm2-windows-startup
call pm2 save
echo.
echo Reboot autostart enabled. After the next restart, the saved apps
echo (web + controller) come back automatically at logon.
pause
