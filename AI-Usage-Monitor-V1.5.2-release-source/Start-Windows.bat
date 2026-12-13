@echo off
cd /d "%~dp0"
if exist "node_modules\electron\dist\electron.exe" (
  "node_modules\electron\dist\electron.exe" .
) else (
  echo Copy this update into your working V1 folder, preserving node_modules.
  pause
)
