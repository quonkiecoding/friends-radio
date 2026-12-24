@echo off
rem Starts Happify on this computer and opens it in the browser.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is missing. Install the LTS version from https://nodejs.org then run this again.
  pause
  exit /b 1
)

if not exist "node_modules\.bin\tsx.cmd" (
  echo First run: installing, this needs internet...
  call npm ci
  if errorlevel 1 (
    echo Installation failed. Read the messages above.
    pause
    exit /b 1
  )
)

call npm run web -- --open
pause
