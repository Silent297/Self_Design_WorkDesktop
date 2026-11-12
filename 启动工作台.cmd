@echo off
cd /d "%~dp0"
call npm run build:renderer
if errorlevel 1 exit /b 1
node scripts\p3\launch.cjs
