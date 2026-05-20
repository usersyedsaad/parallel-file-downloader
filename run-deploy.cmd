@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-pipeline.ps1"
echo.
echo === Done. See deploy-pipeline.log ===
type deploy-pipeline.log
pause
