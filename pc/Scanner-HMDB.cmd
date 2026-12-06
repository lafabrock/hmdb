@echo off
title HMDB - mise a jour de la videotheque
echo Scan des disques en cours, patiente une minute...
powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\Documents\HMDB\hmdb-scan.ps1"
echo.
echo Termine. Recharge le site pour voir les nouveautes.
pause
