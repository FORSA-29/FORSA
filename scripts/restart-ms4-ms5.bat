@echo off
title FORSA - Redemarrage MS4/MS5
rem Double-clic : demarre le script PowerShell compagnon (restart-ms4-ms5.ps1).
rem Options possibles en ligne de commande, ex. : restart-ms4-ms5.bat -StopOnly
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart-ms4-ms5.ps1" %*
echo.
pause
