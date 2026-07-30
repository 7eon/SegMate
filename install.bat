@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   SegMate Viewer - One-click Install and Run (Windows)
echo ============================================================
echo.

REM ---- 1. Check Node.js ----
where node >nul 2>nul
if errorlevel 1 (
    echo [X] Node.js was not found.
    echo     Install Node.js 18 or newer from https://nodejs.org, then re-run.
    goto :error
)
for /f "tokens=1 delims=." %%i in ('node -v') do set NODE_VER=%%i
set NODE_VER=%NODE_VER:v=%
if %NODE_VER% LSS 18 (
    echo [X] Node.js is too old (v%NODE_VER%). Version 18+ is required.
    goto :error
)
echo [OK] Node.js v%NODE_VER% found.

REM ---- 2. Check npm ----
where npm >nul 2>nul
if errorlevel 1 (
    echo [X] npm was not found (it ships with Node.js).
    goto :error
)
echo [OK] npm found.

REM ---- 3. Install dependencies ----
echo.
echo [1/2] Installing dependencies... (this can take a few minutes)
call npm install
if errorlevel 1 (
    echo [X] npm install failed. Check your network / npm settings.
    goto :error
)
echo [OK] Dependencies installed.

REM ---- 4. Run ----
echo.
if /i "%~1"=="build" (
    echo [2/2] Building production bundle and starting preview server...
    call npm run build
    if errorlevel 1 goto :error
    call npm run preview
) else (
    echo [2/2] Starting development server...
    echo       Open http://localhost:5173 in your browser.
    echo       (Close this window to stop the server)
    echo.
    call npm run dev -- --open
)
goto :eof

:error
echo.
echo Setup did not finish. See the messages above.
pause
exit /b 1
