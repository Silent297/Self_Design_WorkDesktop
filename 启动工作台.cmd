@echo off
cd /d "%~dp0"
call npm run build:renderer
if errorlevel 1 goto failed
node scripts\p3\launch.cjs
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo Workspace failed to start. Keep this window open and check the error above.
pause
exit /b 1
