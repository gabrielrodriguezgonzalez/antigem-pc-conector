@echo off
chcp 65001 >nul
title AntiGem - Estado del PC
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Estado-PC.ps1"
echo.
pause
