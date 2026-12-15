@echo off
cd /d "%~dp0"
echo Starting CyberAware HTML + SQLite3 Prototype...
start http://localhost:3040
node server.js
pause
