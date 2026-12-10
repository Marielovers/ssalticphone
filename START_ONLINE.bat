@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 20 or newer: https://nodejs.org/
  pause
  exit /b 1
)
where cloudflared >nul 2>&1
if errorlevel 1 (
  echo Install cloudflared first: winget install --id Cloudflare.cloudflared
  echo Reopen this window after installation.
  pause
  exit /b 1
)
start "Drawing Relay Server" cmd /k node server.js
 timeout /t 2 /nobreak >nul
start "" http://localhost:3000
 echo Join as host in the local browser FIRST, then share the tunnel URL.
cloudflared tunnel --url http://localhost:3000
pause
