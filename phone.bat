@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist node_modules call npm install
echo Open the "Network" address below on a phone or tablet on the same Wi-Fi.
echo Keep this window open while you play.
call npm run wifi
pause
