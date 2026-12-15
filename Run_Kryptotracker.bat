@echo off
chcp 65001 >nul
title Kryptotracker - Windows App & LAN Server
cd /d "%~dp0"

echo ========================================================
echo     Kryptotracker - Krypto, Live-Kurse & Steuer
echo ========================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [*] Erstelle virtuelle Python-Umgebung (.venv)...
    python -m venv .venv
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install --prefer-binary -r requirements.txt
)

if not exist "dist\index.html" (
    echo [*] Baue Frontend (npm run build)...
    call npm run build
)

echo [*] Starte Kryptotracker...
".venv\Scripts\python.exe" main.py %*
if %errorlevel% neq 0 (
    echo [HINWEIS] Kryptotracker wurde mit Code %errorlevel% beendet.
    pause
)
