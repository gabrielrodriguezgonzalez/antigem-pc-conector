@echo off
chcp 65001 >nul
title AntiGem - Smoke tests
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0smoke-tests.ps1" %*
echo.
pause
