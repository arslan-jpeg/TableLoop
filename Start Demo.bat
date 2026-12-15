@echo off
title TableLoop demo - keep this window open
cd /d "%~dp0"
if not exist ".next\BUILD_ID" call npm run build
call npm run demo
pause
