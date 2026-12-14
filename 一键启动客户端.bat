@echo off
chcp 65001 >nul
title A股明牌极速复盘训练场 - 一键启动

cd /d "%~dp0"

set "PY_EXE="
set "PYW_EXE="

where python >nul 2>&1
if %errorlevel%==0 (
    set "PY_EXE=python"
) else (
    where py >nul 2>&1
    if %errorlevel%==0 (
        set "PY_EXE=py"
    ) else if exist "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" (
        set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python314\python.exe"
    ) else if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" (
        set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
    ) else if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
        set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    ) else if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" (
        set "PY_EXE=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
    )
)

if "%PY_EXE%"=="" (
    echo [提示] 未在当前电脑检测到 Python 环境。
    echo 请先安装 Python 3.10 及以上版本（安装时务必勾选 Add Python to PATH）：
    echo https://www.python.org/downloads/
    echo.
    pause
    exit /b 1
)

"%PY_EXE%" -c "import baostock" >nul 2>&1
if not %errorlevel%==0 (
    echo 首次运行，正在自动安装联网行情依赖 baostock（离线直接玩本地缓存也可使用）...
    "%PY_EXE%" -m pip install -r requirements.txt
)

where pythonw >nul 2>&1
if %errorlevel%==0 (
    start "" pythonw "%~dp0launch_desktop.pyw"
) else if exist "%LOCALAPPDATA%\Programs\Python\Python314\pythonw.exe" (
    start "" "%LOCALAPPDATA%\Programs\Python\Python314\pythonw.exe" "%~dp0launch_desktop.pyw"
) else (
    start "" "%PY_EXE%" "%~dp0launch_desktop.pyw"
)
exit /b 0
