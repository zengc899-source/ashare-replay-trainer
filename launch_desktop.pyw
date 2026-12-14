"""
A股明牌极速复盘训练场 - 独立桌面客户端启动器（无黑色命令行窗口，独立客户端窗口模式）
双击「A股明牌复盘训练场」快捷方式或直接用 pythonw.exe 运行本文件即可。
"""
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from http.server import ThreadingHTTPServer
from backend.config import HOST, PORT
from server import ReplayHTTPHandler

URL = f"http://{HOST}:{PORT}"
PROFILE_DIR = BASE_DIR / "data" / "client_profile"


def is_port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


def find_app_browser() -> str:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    return ""


def main() -> None:
    srv = None
    if not is_port_open(HOST, PORT):
        srv = ThreadingHTTPServer((HOST, PORT), ReplayHTTPHandler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        for _ in range(30):
            if is_port_open(HOST, PORT):
                break
            time.sleep(0.1)

    browser = find_app_browser()
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    if browser:
        cmd = [
            browser,
            f"--app={URL}",
            f"--user-data-dir={PROFILE_DIR}",
            "--window-size=1440,900",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-features=msEdgeSidebarV2",
        ]
        proc = subprocess.Popen(cmd)
        # 等待用户关闭客户端窗口，随后自动清理内嵌服务
        proc.wait()
    else:
        import webbrowser
        webbrowser.open(URL)
        if srv is not None:
            while True:
                time.sleep(1)

    if srv is not None:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    main()
