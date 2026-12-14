@echo off
chcp 65001 >nul
title 一键更新行情并发布到 GitHub Pages 网站

cd /d "%~dp0"
set "PATH=C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;%PATH%"
set "PY=C:\Users\zcx\AppData\Local\Programs\Python\Python314\python.exe"
if not exist "%PY%" set "PY=python"

echo ============================================================
echo   [1/3] 正在从 BaoStock 增量同步最新交易日行情...
echo ============================================================
"%PY%" -m backend.fetch_initial_data
if not %errorlevel%==0 (
    echo [错误] 行情同步失败，请检查网络后重试。
    pause
    exit /b 1
)

echo.
echo ============================================================
echo   [2/3] 正在重新打包静态网站到 docs\ ...
echo ============================================================
"%PY%" -m backend.build_static_site
if not %errorlevel%==0 (
    echo [错误] 打包失败。
    pause
    exit /b 1
)
rmdir /s /q docs >nul 2>&1
xcopy /e /i /y dist_web docs >nul

echo.
echo ============================================================
echo   [3/3] 正在推送到 GitHub 自动更新公网网站...
echo ============================================================
git add data/cache docs public backend
git diff --cached --quiet
if %errorlevel%==0 (
    echo 数据已是最新，无需重复推送。
) else (
    git commit -m "Update market data and rebuild GitHub Pages"
    git push origin main
    echo.
    echo 推送成功！约 30 秒后公网网址自动刷新生效：
    echo https://zengc899-source.github.io/ashare-replay-trainer/
)
echo.
pause
