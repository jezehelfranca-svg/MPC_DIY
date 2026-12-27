@echo off
setlocal
cd /d "%~dp0"
if not defined MPC_REBUILD_PYTHON if exist "D:\AudioCraft\myenv\Scripts\python.exe" set "MPC_REBUILD_PYTHON=D:\AudioCraft\myenv\Scripts\python.exe"
set "PORT=4318"
curl.exe --silent --fail --max-time 2 http://127.0.0.1:4318/api/rebuild | findstr /C:"local" >nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:4318/"
  exit /b 0
)
if not exist "node_modules\.bin\tsx.cmd" (
  call npm.cmd ci --legacy-peer-deps
  if errorlevel 1 goto failed
)
if not exist "dist\index.html" (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
echo Opening the local studio. Keep this window open while working.
set "MPC_OPEN_BROWSER=1"
call npm.cmd run studio
if not errorlevel 1 exit /b
:failed
echo Check SONG_REBUILD.md for setup and troubleshooting.
pause
