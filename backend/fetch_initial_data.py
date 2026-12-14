"""
批量拉取初始真实历史数据到本地缓存：
- 上证指数（sh.000001）：最近 5 年真实日线
- 12 只代表性 A 股：最近 5 年真实前复权日线 + 最近约 90 天真实 5 分钟前复权 K 线
运行方式：python -m backend.fetch_initial_data
"""
import sys
from .config import BENCHMARK_INDICES, STOCK_POOL
from .data_sources import BaoStockClient, DataSourceError, fetch_and_cache_index, fetch_and_cache_stock


def main() -> int:
    print("=== A股明牌极速复盘训练场：拉取真实历史行情缓存 ===")
    print("数据源：BaoStock (证券宝开源接口) | 复权口径：前复权 (qfq) | 分时频率：真实 5 分钟 K 线")
    ok_count = 0
    fail_list = []

    try:
        with BaoStockClient() as client:
            for idx in BENCHMARK_INDICES:
                code = idx["code"]
                name = idx["name"]
                try:
                    data = fetch_and_cache_index(code, client=client)
                    daily = data["daily"]
                    print(f"[指数 OK] {name} ({code}): {len(daily)} 条日线 ({daily[0]['date']} ~ {daily[-1]['date']})")
                except DataSourceError as exc:
                    print(f"[指数 FAIL] {name} ({code}): {exc}")
                    fail_list.append((code, str(exc)))

            for stock in STOCK_POOL:
                code = stock["code"]
                name = stock["name"]
                try:
                    data = fetch_and_cache_stock(code, client=client)
                    daily = data["daily"]
                    m5_days = sorted(data["intradayByDate"].keys())
                    m5_info = f"{len(m5_days)} 个交易日 ({m5_days[0]} ~ {m5_days[-1]})" if m5_days else "0 天（缺失）"
                    print(
                        f"[个股 OK] {name} ({code}): 日线 {len(daily)} 条 ({daily[0]['date']} ~ {daily[-1]['date']}) | 真实5分钟K线 {m5_info}"
                    )
                    ok_count += 1
                except DataSourceError as exc:
                    print(f"[个股 FAIL] {name} ({code}): {exc}")
                    fail_list.append((code, str(exc)))
    except DataSourceError as exc:
        print(f"[致命错误] {exc}")
        return 1

    print(f"\n完成：成功 {ok_count}/{len(STOCK_POOL)} 只股票，失败 {len(fail_list)} 项。")
    if fail_list:
        for code, err in fail_list:
            print(f"  - {code}: {err}")
    return 0 if ok_count > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
