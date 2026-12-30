@echo off
cd /d "%~dp0"
node "%~dp0CarDrive-LAN.mjs" --open %*
pause
