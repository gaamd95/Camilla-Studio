@echo off
rem Avvia Camilla Studio e apre il browser.
rem Se in studio.yml hai cambiato "port", cambia anche STUDIO_URL qui sotto.
setlocal
set "STUDIO_URL=http://localhost:5010"
title Camilla Studio
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js non trovato. Installalo da https://nodejs.org e riprova.
  goto :fail
)

if not exist "node_modules\" (
  echo Prima installazione: scarico le dipendenze...
  call npm.cmd ci
  if errorlevel 1 goto :fail
)

if not exist "dist\index.html" (
  echo Compilo l'interfaccia...
  call npm.cmd run build
  if errorlevel 1 goto :fail
)

if not exist "studio.yml" (
  echo Nota: studio.yml non trovato, uso studio.example.yml.
)

rem Apre il browser dopo un paio di secondi, quando il server e' partito.
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start "" %STUDIO_URL%"

echo Camilla Studio in esecuzione su %STUDIO_URL%
echo Chiudi questa finestra (o premi Ctrl+C) per fermarlo.
call npm.cmd start
if errorlevel 1 goto :fail
goto :eof

:fail
echo.
echo Camilla Studio non e' partito. Leggi il messaggio qui sopra.
pause
exit /b 1
