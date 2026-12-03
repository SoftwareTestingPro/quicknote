@echo off
title QuickNote - Python Web Server

cd /d "C:\Users\sushi\Projects\FutureLab\quicknote"

echo ========================================================
echo  Starting QuickNote Python Web Server
echo  URL: http://localhost:8888
echo ========================================================
echo.
echo Current directory:
cd
echo.

start msedge "http://localhost:8888"

python -m http.server 8888

pause