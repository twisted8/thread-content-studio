@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22+ from https://nodejs.org/ then run this file again.
  pause
  exit /b 1
)
call npm run setup
if errorlevel 1 (
  pause
  exit /b 1
)
call npm run open
if errorlevel 1 pause
