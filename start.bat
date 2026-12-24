@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js from https://nodejs.org and try again.
  pause
  exit /b 1
)
rem If the app is already running, just show it again.
curl -s http://localhost:5173 | findstr /C:"<title>MIDI Keyboard" >nul
if not errorlevel 1 (
  start "" http://localhost:5173
  exit /b
)
if not exist node_modules call npm install
call npm start
pause
