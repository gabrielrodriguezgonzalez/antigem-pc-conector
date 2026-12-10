@echo off
chcp 65001 >nul
title AntiGem - Descubrir dispositivos en la LAN
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Descubrir-PC.ps1" %*
echo.
pause
