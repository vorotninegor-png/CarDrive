@echo off
cd /d "%~dp0"
setlocal
set "CARDRIVE_NODE=node"
if exist "%~dp0runtime\node.exe" set "CARDRIVE_NODE=%~dp0runtime\node.exe"
"%CARDRIVE_NODE%" "%~dp0CarDrive-LAN.mjs" --open %*
pause
