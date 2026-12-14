@echo off
chcp 65001 >nul
title A股明牌极速复盘训练场

netstat -ano | findstr ":8765" | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo 服务已在运行，正在为您打开浏览器...
    start "" "http://127.0.0.1:8765"
    exit /b 0
)

echo ==================================================
echo   A股明牌极速复盘训练场（纯模拟历史回放）
echo   声明：历史回放，不代表未来，不构成投资建议。
echo   提示：关闭本黑色窗口即停止本地服务
echo ==================================================
echo.

start /b "" cmd /c "timeout /t 1 /nobreak >nul && start "" http://127.0.0.1:8765"
"C:\Users\zcx\AppData\Local\Programs\Python\Python314\python.exe" "%~dp0server.py"
pause
