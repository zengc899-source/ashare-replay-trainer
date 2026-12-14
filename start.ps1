# A股明牌极速复盘训练场 - Windows 一键启动脚本
$ErrorActionPreference = "Stop"

$py = "C:\Users\zcx\AppData\Local\Programs\Python\Python314\python.exe"
if (-not (Test-Path $py)) {
    $py = "python"
}

Write-Host "正在启动 A股明牌极速复盘训练场（纯模拟历史回放）..." -ForegroundColor Cyan
Write-Host "本地地址: http://127.0.0.1:8765" -ForegroundColor Green
Write-Host "声明: 历史回放，不代表未来，不构成投资建议。" -ForegroundColor Yellow

& $py "$PSScriptRoot\server.py"
