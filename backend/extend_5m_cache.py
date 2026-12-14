"""
增量补齐全部股票的真实 5 分钟 K 线至近 5 个月（约 105-110 个交易日）。
绝不覆盖已有缓存，仅合并缺失区间。
"""
import sys
from .cache_manager import load_stock_cache, save_stock_cache, validate_intraday_bars
from .config import STOCK_POOL
from .data_sources import BaoStockClient, DataSourceError

BACKFILL_START = "2026-07-06"
BACKFILL_END = "2026-09-15"


def main() -> int:
    print(f"=== 增量扩展真实 5 分钟 K 线至近 5 个月 ({BACKFILL_START} ~ {BACKFILL_END}) ===", flush=True)
    with BaoStockClient() as client:
        for stock in STOCK_POOL:
            code = stock["code"]
            name = stock["name"]
            cached = load_stock_cache(code)
            if not cached:
                print(f"[跳过] {name}({code}) 尚无基础缓存", flush=True)
                continue
            existing = dict(cached.get("intradayByDate", {}))
            existing_dates = sorted(existing.keys())
            if existing_dates and existing_dates[0] <= "2026-07-10":
                print(f"[已满5个月] {name}({code}): {len(existing_dates)} 个交易日 ({existing_dates[0]} ~ {existing_dates[-1]})", flush=True)
                continue
            try:
                raw_5m = client.query_5m(code, BACKFILL_START, BACKFILL_END)
                new_by_date, warnings = validate_intraday_bars(raw_5m)
                existing.update(new_by_date)
                cached["intradayByDate"] = dict(sorted(existing.items()))
                if warnings:
                    cached["warnings"] = list(cached.get("warnings", [])) + warnings
                save_stock_cache(code, cached)
                all_dates = sorted(cached["intradayByDate"].keys())
                print(f"[扩展 OK] {name}({code}): 现有 {len(all_dates)} 个交易日 ({all_dates[0]} ~ {all_dates[-1]})", flush=True)
            except DataSourceError as exc:
                print(f"[扩展 FAIL] {name}({code}): {exc}", flush=True)
    print("=== 5 个月真实 5 分钟 K 线扩展完成 ===", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
