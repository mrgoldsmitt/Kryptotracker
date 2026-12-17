@echo off
chcp 65001 >nul
title Kryptotracker - Windows Installer Builder
cd /d "%~dp0"

echo ========================================================
echo     Kryptotracker - Installer ^& Standalone EXE Builder
echo ========================================================
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [*] Erstelle Windows Python-Umgebung...
    python -m venv .venv
    ".venv\Scripts\python.exe" -m pip install --upgrade pip
    ".venv\Scripts\python.exe" -m pip install --prefer-binary -r requirements.txt pyinstaller
)

echo [*] Schritt 1: Baue Frontend & Standalone Windows-Anwendung...
".venv\Scripts\python.exe" build_windows.py
if %errorlevel% neq 0 (
    echo [FEHLER] Build fehlgeschlagen.
    pause
    exit /b 1
)

echo.
echo [ERFOLG] Standalone EXE erstellt in: dist_windows\Kryptotracker\Kryptotracker.exe
echo.

set "ISCC="
if exist "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" set "ISCC=C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
if exist "C:\Program Files\Inno Setup 6\ISCC.exe" set "ISCC=C:\Program Files\Inno Setup 6\ISCC.exe"

if defined ISCC (
    echo [*] Schritt 2: Erstelle Setup-Installationsdatei mit Inno Setup...
    "%ISCC%" installer.iss
    if %errorlevel% equ 0 (
        echo [FERTIG!] Installer erstellt in: installer_output\Kryptotracker_Setup_v2.3.5.exe
    )
) else (
    echo [HINWEIS] Inno Setup 6 nicht gefunden. Standalone EXE liegt unter dist_windows\Kryptotracker\Kryptotracker.exe
)

echo.
pause
