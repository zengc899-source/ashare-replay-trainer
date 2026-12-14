"""
构建纯静态网站发布目录 (dist_web/)，用于部署到 Netlify 等公网平台。
将 public/ 静态资源 + 全部 17 只股票本地真实缓存 + 上证指数 + 事件库导出为静态 JSON。
"""
import json
import shutil
from pathlib import Path

from .cache_manager import get_index_summary_list, get_stock_summary_list, load_index_cache, load_stock_cache
from .config import BASE_DIR, DATA_SOURCE, INDEX_MAP, PUBLIC_DIR, STOCK_MAP
from .events_catalog import get_events_for_stock

DIST_DIR = BASE_DIR / "dist_web"


def build() -> None:
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    shutil.copytree(PUBLIC_DIR, DIST_DIR)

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
