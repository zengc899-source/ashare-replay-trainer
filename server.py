"""
A股明牌极速复盘训练场 - 本地 Web 服务（纯 Python 标准库实现，零 Node 依赖）。
提供：
1. 静态前端文件服务（public/）
2. 本地缓存行情查询 API（个股日线前复权 + 真实5分钟K线 + 上证指数日线）
3. 事件库 API
4. 合规数据源联网更新与按需历史 5 分钟 K 线拉取 API（带限流与明确错误提示）
"""
import json
import mimetypes
import os
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from backend.cache_manager import (
    get_index_summary_list,
    get_stock_summary_list,
    load_index_cache,
    load_stock_cache,
)
from backend.config import (
    DATA_SOURCE,
    HOST,
    INDEX_MAP,
    PORT,
    PUBLIC_DIR,
    STOCK_MAP,
    TUSHARE_TOKEN,
)
from backend.data_sources import (
    DataSourceError,
    fetch_and_cache_index,
    fetch_and_cache_stock,
    fetch_stock_intraday_range,
)
from backend.events_catalog import get_events_for_stock
from backend.campaigns_catalog import get_campaigns_list

# 确保 .js / .css / .mjs MIME 类型正确
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("application/javascript; charset=utf-8", ".mjs")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("application/json; charset=utf-8", ".json")


class ReplayHTTPHandler(BaseHTTPRequestHandler):
    server_version = "AShareReplayTrainer/1.0"

    def log_message(self, format: str, *args) -> None:
        sys.stdout.write(f"[HTTP] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()

    def _send_json(self, data, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path.startswith("/api/"):
            self._handle_api_get(path, parse_qs(parsed.query))
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path.startswith("/api/"):
            self._handle_api_post(path)
            return

        self._send_json({"error": "Not Found"}, HTTPStatus.NOT_FOUND)

    def _handle_api_get(self, path: str, query: dict) -> None:
        if path == "/api/health":
            self._send_json({
                "status": "ok",
                "dataSource": DATA_SOURCE,
                "tushareConfigured": bool(TUSHARE_TOKEN),
                "disclaimer": "纯模拟复盘训练游戏：历史回放，不代表未来，不构成投资建议。严禁接入真实交易、真实资金、充值提现与荐股。",
            })
            return

        if path == "/api/stocks":
            self._send_json({
                "stocks": get_stock_summary_list(),
                "indices": get_index_summary_list(),
                "dataSource": DATA_SOURCE,
            })
            return

        if path.startswith("/api/stock/"):
            code = path.replace("/api/stock/", "", 1).strip()
            if code not in STOCK_MAP:
                self._send_json({"error": f"不支持的股票代码: {code}"}, HTTPStatus.NOT_FOUND)
                return
            cached = load_stock_cache(code)
            if not cached:
                self._send_json(
                    {
                        "error": f"{STOCK_MAP[code]['name']}({code}) 尚无本地真实行情缓存，请点击「联网更新」或运行 python -m backend.fetch_initial_data。",
                        "code": code,
                        "missingData": True,
                    },
                    HTTPStatus.NOT_FOUND,
                )
                return
            self._send_json(cached)
            return

        if path.startswith("/api/index/"):
            code = path.replace("/api/index/", "", 1).strip()
            if code not in INDEX_MAP:
                self._send_json({"error": f"不支持的指数代码: {code}"}, HTTPStatus.NOT_FOUND)
                return
            cached = load_index_cache(code)
            if not cached:
                self._send_json(
                    {
                        "error": f"{INDEX_MAP[code]['name']}({code}) 尚无本地缓存，请先联网更新。",
                        "code": code,
                        "missingData": True,
                    },
                    HTTPStatus.NOT_FOUND,
                )
                return
            self._send_json(cached)
            return

        if path == "/api/campaigns":
            self._send_json({"campaigns": get_campaigns_list()})
            return

        if path.startswith("/api/events/"):
            code = path.replace("/api/events/", "", 1).strip()
            if code not in STOCK_MAP:
                self._send_json({"error": f"不支持的股票代码: {code}"}, HTTPStatus.NOT_FOUND)
                return
            self._send_json({
                "code": code,
                "events": get_events_for_stock(code),
                "coverageNote": "事件库收录精选历史重大公告、宏观政策与明确标注的「传闻／未证实」案例；未接入付费全量历史新闻源，未收录日期无事件提示。",
            })
            return

        self._send_json({"error": f"未知 API 路径: {path}"}, HTTPStatus.NOT_FOUND)

    def _handle_api_post(self, path: str) -> None:
        try:
            body = self._read_json_body()
        except Exception:
            self._send_json({"error": "请求体 JSON 格式错误"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/refresh":
            code = str(body.get("code", "")).strip()
            kind = str(body.get("kind", "stock")).strip()
            try:
                if kind == "index":
                    data = fetch_and_cache_index(code or "sh.000001")
                    self._send_json({
                        "ok": True,
                        "code": data["code"],
                        "dailyCount": len(data["daily"]),
                        "warnings": data.get("warnings", []),
                        "updatedAt": data.get("updatedAt"),
                    })
                else:
                    if code not in STOCK_MAP:
                        self._send_json({"error": f"未知股票代码: {code}"}, HTTPStatus.BAD_REQUEST)
                        return
                    data = fetch_and_cache_stock(code)
                    self._send_json({
                        "ok": True,
                        "code": data["code"],
                        "dailyCount": len(data["daily"]),
                        "intradayDaysCount": len(data.get("intradayByDate", {})),
                        "warnings": data.get("warnings", []),
                        "updatedAt": data.get("updatedAt"),
                    })
            except DataSourceError as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/fetch-intraday":
            code = str(body.get("code", "")).strip()
            start_date = str(body.get("startDate", "")).strip()
            end_date = str(body.get("endDate", "")).strip()
            if not code or not start_date or not end_date:
                self._send_json(
                    {"error": "缺少必填参数: code, startDate, endDate"},
                    HTTPStatus.BAD_REQUEST,
                )
                return
            try:
                result = fetch_stock_intraday_range(code, start_date, end_date)
                self._send_json({"ok": True, **result})
            except DataSourceError as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_GATEWAY)
            return

        self._send_json({"error": f"未知 POST API 路径: {path}"}, HTTPStatus.NOT_FOUND)

    def _serve_static(self, req_path: str) -> None:
        if req_path == "/" or req_path == "":
            rel = "index.html"
        else:
            rel = req_path.lstrip("/")

        target = (PUBLIC_DIR / rel).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            self._send_json({"error": "文件不存在"}, HTTPStatus.NOT_FOUND)
            return

        mime, _ = mimetypes.guess_type(str(target))
        if not mime:
            mime = "application/octet-stream"
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


def run_server() -> None:
    server = ThreadingHTTPServer((HOST, PORT), ReplayHTTPHandler)
    url = f"http://{HOST}:{PORT}"
    print("=" * 60)
    print("  A股明牌极速复盘训练场 (纯模拟游戏)")
    print(f"  本地访问地址: {url}")
    print(f"  数据源配置:   {DATA_SOURCE}")
    print("  声明: 历史回放，不代表未来，不构成投资建议。")
    print("=" * 60)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止。")
        server.server_close()


if __name__ == "__main__":
    run_server()
