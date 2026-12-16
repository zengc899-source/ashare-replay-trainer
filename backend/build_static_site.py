"""
构建纯静态网站发布目录 (dist_web/)，用于部署到 Netlify 等公网平台。
将 public/ 静态资源 + 全部 17 只股票本地真实缓存 + 上证指数 + 事件库导出为静态 JSON。
"""
import json
import re
import shutil
import time
from pathlib import Path

from .cache_manager import get_index_summary_list, get_stock_summary_list, load_index_cache, load_stock_cache
from .config import BASE_DIR, DATA_SOURCE, INDEX_MAP, PUBLIC_DIR, STOCK_MAP
from .events_catalog import get_events_for_stock
from .campaigns_catalog import get_campaigns_list

DIST_DIR = BASE_DIR / "dist_web"


def _stamp_asset_versions(dist_dir: Path, ver: str) -> None:
    """为静态站点的 CSS / ES Module JS 自动追加版本号参数，彻底避免 GitHub Pages / 浏览器旧缓存问题。"""
    index_path = dist_dir / "index.html"
    if index_path.exists():
        html = index_path.read_text(encoding="utf-8")
        html = html.replace("./css/style.css", f"./css/style.css?v={ver}")
        html = html.replace("./js/app.js", f"./js/app.js?v={ver}")
        index_path.write_text(html, encoding="utf-8")

    js_dir = dist_dir / "js"
    if js_dir.exists():
        pattern = re.compile(r"(from\s+['\"])(\./[a-zA-Z0-9_-]+\.js)(['\"])")
        for js_file in js_dir.glob("*.js"):
            src = js_file.read_text(encoding="utf-8")
            updated = pattern.sub(rf"\1\2?v={ver}\3", src)
            js_file.write_text(updated, encoding="utf-8")


def build() -> None:
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    shutil.copytree(PUBLIC_DIR, DIST_DIR)
    _stamp_asset_versions(DIST_DIR, str(int(time.time())))

    static_data_dir = DIST_DIR / "static_data"
    static_data_dir.mkdir(parents=True, exist_ok=True)

    # 1. 导出股票与指数列表摘要
    stocks_payload = {
        "stocks": get_stock_summary_list(),
        "indices": get_index_summary_list(),
        "dataSource": DATA_SOURCE,
        "staticSite": True,
    }
    (static_data_dir / "stocks.json").write_text(
        json.dumps(stocks_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # 1.5 导出沉浸式深度复盘专题库
    (static_data_dir / "campaigns.json").write_text(
        json.dumps({"campaigns": get_campaigns_list()}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # 2. 导出指数缓存
    for code in INDEX_MAP:
        data = load_index_cache(code)
        if data:
            (static_data_dir / f"index_{code}.json").write_text(
                json.dumps(data, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )

    # 3. 导出个股缓存与事件
    exported = 0
    for code in STOCK_MAP:
        data = load_stock_cache(code)
        if data:
            (static_data_dir / f"stock_{code}.json").write_text(
                json.dumps(data, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            exported += 1
        events_payload = {
            "code": code,
            "events": get_events_for_stock(code),
        }
        (static_data_dir / f"events_{code}.json").write_text(
            json.dumps(events_payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    print(f"Static site built at {DIST_DIR}: {exported} stocks exported.")


if __name__ == "__main__":
    build()
