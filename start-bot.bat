@echo off
title Crypto Casino Bot
cd /d "%~dp0"
rem Double-click to start the bot. If it ever stops or crashes, it starts again after 5 seconds.
rem To stop it for good, close this window.
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Installing packages... & call npm install)
:loop
echo.
echo [%date% %time:~0,8%] Starting the bot...
node src/index.js
echo.
echo [%date% %time:~0,8%] The bot stopped. Starting it again in 5 seconds (close this window to stop it).
timeout /t 5 /nobreak >nul
goto loop
