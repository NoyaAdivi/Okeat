@echo off
title Okeat - check town spots
cd /d "%~dp0.."
chcp 65001 >nul
echo.
echo   Checking the spots of the towns list (about 20 minutes, you can stop and run again)...
echo.
node scripts/check-localities.mjs
echo.
echo   Running the tests...
call npm test
echo.
pause
