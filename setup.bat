@echo off
setlocal
cd /d "%~dp0"
echo === Crypto Casino Bot: GitHub setup ===
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo Installing Git... ^(click Yes if Windows asks^)
  winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements
  if errorlevel 1 (
    echo.
    echo Git install failed. Install it from https://git-scm.com then run push.bat.
    pause
    exit /b 1
  )
)
set "PATH=%PATH%;C:\Program Files\Git\cmd"

where git >nul 2>nul || (echo Git still not found. Close this window, open it again and run push.bat. & pause & exit /b 1)
echo Git is ready.
echo.
echo Pushing the bot to GitHub. A GitHub sign-in window may open; sign in there.
echo.
call "%~dp0push.bat"
