@echo off
:: Kintaku — lanzador de desarrollo
cd /d D:\kintaku

:: Python 3.12 en PATH
set PATH=%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%PATH%

:: Variables para Cargo (descarga de crates con SSL en Windows)
set CARGO_HTTP_CHECK_REVOKE=false

:: Encoding UTF-8 para el sidecar Python (tildes y acentos)
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1

start "Kintaku Dev" /min cmd /c "npm run tauri dev"
