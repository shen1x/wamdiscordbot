@echo off
setlocal
cd /d "%~dp0"

set "REPO=https://github.com/shen1x/wamdiscordbot.git"

set "PATH=%PATH%;C:\Program Files\Git\cmd"
where git >nul 2>nul || (echo Git is not installed. Run setup.bat first. & pause & exit /b 1)

rem --- Make sure secrets and player data never go to GitHub ---
if not exist .gitignore type nul > .gitignore
for %%L in ("node_modules/" ".env" "data.json" "data.json.tmp" "data.json.backup-*") do (
  findstr /x /c:%%L .gitignore >nul || echo %%~L>>.gitignore
)

rem --- First run: set up the repo ---
if not exist .git (
  git init
  git branch -M main
)
for /f %%N in ('git config user.name') do set "GN=%%N"
if not defined GN git config user.name "shen1x"
for /f %%E in ('git config user.email') do set "GE=%%E"
if not defined GE git config user.email "shen1x@users.noreply.github.com"
git remote get-url origin >nul 2>nul || git remote add origin %REPO%
git remote set-url origin %REPO%

rem --- Remove secrets/data from git if they were ever tracked (files stay on disk) ---
git rm -r --cached --quiet --ignore-unmatch .env data.json node_modules >nul 2>nul
for %%F in (data.json.backup-*) do git rm --cached --quiet --ignore-unmatch "%%F" >nul 2>nul

rem --- Commit everything that changed ---
git add -A
git diff --cached --quiet && (echo No changes to push.) || (
  git commit -m "Bot update %date% %time:~0,8%"
)

rem --- Sync with GitHub and push ---
git pull --rebase --allow-unrelated-histories origin main >nul 2>nul
git push -u origin main
if errorlevel 1 (
  echo.
  echo Push failed. Copy the error above and send it to Claude.
) else (
  echo.
  echo Done! GitHub is up to date.
)
pause
