@echo off
chcp 65001 >nul
title Kryptotracker - Windows Firewall Freigabe
echo ====================================================================
echo   Kryptotracker - Windows Firewall Freigabe fuer lokales Netzwerk
echo ====================================================================
echo.
echo Dieses Skript richtet eine Firewall-Ausnahmeregel fuer Port 21430 ein,
echo damit du vom Smartphone, Tablet oder anderen PCs im WLAN auf
echo Kryptotracker zugreifen kannst.
echo.

net session >nul 2>&1
if %errorLevel% == 0 (
    echo Administratorrechte vorhanden. Richte Regel ein...
    netsh advfirewall firewall delete rule name="Kryptotracker LAN (Port 21430)" >nul 2>&1
    netsh advfirewall firewall add rule name="Kryptotracker LAN (Port 21430)" dir=in action=allow protocol=TCP localport=21430 profile=any
    echo.
    echo [ERFOLG] Port 21430 wurde in der Windows Defender Firewall freigegeben!
    echo.
) else (
    echo Fordere Administratorrechte (UAC) an...
    powershell -Command "Start-Process cmd -ArgumentList '/c `\"%~f0`\"' -Verb RunAs"
    exit /b
)

pause
