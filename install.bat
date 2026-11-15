@echo off
rem Camilla Studio - installazione guidata (lancia install.ps1). Accetta gli stessi parametri.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
