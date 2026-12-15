@echo off
title Reset TableLoop demo data
cd /d "%~dp0"
echo This deletes all demo orders and changes. Stop the demo first.
pause
call npm run reset
pause
