"""
合规行情数据源模块：
- 默认接入 BaoStock（http://baostock.com，免费开源证券数据平台）：
  * 日线：前复权（adjustflag="2"），真实开高低收、成交量、成交额、昨收、停牌状态、ST 标识
  * 分时：真实 5 分钟 K 线（frequency="5"，adjustflag="2"），明确标注「5 分钟 K 线」，绝不冒充 1 分钟
- 预留 Tushare Pro 适配器（配置 TUSHARE_TOKEN 后可扩展接入官方授权数据）
- 内置限流、指数退避重试与明确错误返回，绝不硬爬非官方接口，绝不用假数据补齐。
"""
import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from .cache_manager import (
    load_index_cache,
    load_stock_cache,
    save_index_cache,
    save_stock_cache,
    validate_daily_bars,
    validate_intraday_bars,
)
from .config import (
    DAILY_YEARS,
    INDEX_MAP,
    INTRADAY_RECENT_DAYS,
    MAX_RETRIES,
    RATE_LIMIT_DELAY_SEC,
    RETRY_BACKOFF_SEC,
    STOCK_MAP,
)

_bs_lock = threading.Lock()


class DataSourceError(RuntimeError):
    """明确的数据源拉取异常（限流、网络中断、上游无数据等）。"""


def _format_bs_time(raw_time: str) -> str:
    """将 BaoStock 的 17 位时间戳 (YYYYMMDDHHMMSSmmm) 转为 HH:MM。"""
    s = str(raw_time).strip()
    if len(s) >= 12:
        return f"{s[8:10]}:{s[10:12]}"
    return s


def _with_retry(fn, label: str):
    last_err: Optional[Exception] = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            time.sleep(RATE_LIMIT_DELAY_SEC)
            return fn()
        except Exception as exc:
            last_err = exc
            if attempt < MAX_RETRIES:
                wait_sec = RETRY_BACKOFF_SEC * (2 ** (attempt - 1))
                time.sleep(wait_sec)
    raise DataSourceError(f"[{label}] 拉取失败（已重试 {MAX_RETRIES} 次）：{last_err}")


class BaoStockClient:
    """BaoStock 会话封装（线程安全 + 限流 + 重试）。"""

    SOURCE_NAME = "BaoStock (证券宝开源接口)"

    def __init__(self) -> None:
        try:
            import baostock as bs  # type: ignore
        except ImportError as exc:
            raise DataSourceError(
                "未安装 baostock 库。请运行: pip install -r requirements.txt"
            ) from exc
        self._bs = bs
        self._logged_in = False

    def __enter__(self) -> "BaoStockClient":
        _bs_lock.acquire()
        lg = self._bs.login()
        if lg.error_code != "0":
            _bs_lock.release()
            raise DataSourceError(f"BaoStock 登录失败: [{lg.error_code}] {lg.error_msg}")
        self._logged_in = True
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        try:
            if self._logged_in:
                self._bs.logout()
        finally:
            self._logged_in = False
            _bs_lock.release()

    def _reconnect(self) -> None:
        try:
            self._bs.logout()
        except Exception:
            pass
        lg = self._bs.login()
        if lg.error_code != "0":
            raise DataSourceError(f"BaoStock 重连失败: [{lg.error_code}] {lg.error_msg}")
        self._logged_in = True

    def _run_with_reconnect(self, fn, label: str):
        last_err: Optional[Exception] = None
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                time.sleep(RATE_LIMIT_DELAY_SEC)
                return fn()
            except Exception as exc:
                last_err = exc
                if attempt < MAX_RETRIES:
                    wait_sec = RETRY_BACKOFF_SEC * (2 ** (attempt - 1))
                    time.sleep(wait_sec)
                    try:
                        self._reconnect()
                    except Exception:
                        pass
        raise DataSourceError(f"[{label}] 拉取失败（已重试 {MAX_RETRIES} 次）：{last_err}")

    def query_daily(
        self,
        code: str,
        start_date: str,
        end_date: str,
        is_index: bool = False,
    ) -> List[Dict[str, Any]]:
        fields = (
            "date,open,high,low,close,preclose,volume,amount"
            if is_index
            else "date,open,high,low,close,preclose,volume,amount,tradestatus,isST"
        )
        adjustflag = "3" if is_index else "2"  # 指数不复权(3)；个股前复权(2)

        def _do():
            rs = self._bs.query_history_k_data_plus(
                code,
                fields,
                start_date=start_date,
                end_date=end_date,
                frequency="d",
                adjustflag=adjustflag,
            )
            if rs.error_code != "0":
                raise DataSourceError(f"BaoStock 日线错误 [{rs.error_code}]: {rs.error_msg}")
            rows: List[Dict[str, Any]] = []
            while rs.next():
                row = rs.get_row_data()
                item = dict(zip(rs.fields, row))
                rows.append(item)
            return rows

        return self._run_with_reconnect(_do, f"BaoStock 日线 {code}")

    def query_5m(
        self,
        code: str,
        start_date: str,
        end_date: str,
    ) -> List[Dict[str, Any]]:
        fields = "date,time,open,high,low,close,volume,amount"

        def _do():
            rs = self._bs.query_history_k_data_plus(
                code,
                fields,
                start_date=start_date,
                end_date=end_date,
                frequency="5",
                adjustflag="2",  # 前复权
            )
            if rs.error_code != "0":
                raise DataSourceError(f"BaoStock 5分钟K线错误 [{rs.error_code}]: {rs.error_msg}")
            rows: List[Dict[str, Any]] = []
            while rs.next():
                row = rs.get_row_data()
                item = dict(zip(rs.fields, row))
                item["time"] = _format_bs_time(item.get("time", ""))
                rows.append(item)
            return rows

        return self._run_with_reconnect(_do, f"BaoStock 5分钟K线 {code} ({start_date}~{end_date})")


def fetch_and_cache_index(
    code: str = "sh.000001",
    years: int = DAILY_YEARS,
    client: Optional[BaoStockClient] = None,
    incremental: bool = True,
) -> Dict[str, Any]:
    if code not in INDEX_MAP:
        raise DataSourceError(f"未知指数代码: {code}")

    existing = load_index_cache(code) if incremental else None
    existing_daily = list(existing.get("daily", [])) if existing else []

    end_dt = datetime.now()
    if existing_daily:
        last_dt = datetime.strptime(existing_daily[-1]["date"], "%Y-%m-%d")
        start_dt = last_dt - timedelta(days=7)
    else:
        start_dt = end_dt - timedelta(days=365 * years + 15)
    start_str = start_dt.strftime("%Y-%m-%d")
    end_str = end_dt.strftime("%Y-%m-%d")

    def _run(c: BaoStockClient):
        raw_daily = c.query_daily(code, start_str, end_str, is_index=True)
        new_daily, warnings = validate_daily_bars(raw_daily)
        merged_map = {b["date"]: b for b in existing_daily}
        for b in new_daily:
            merged_map[b["date"]] = b
        valid_daily = sorted(merged_map.values(), key=lambda x: x["date"])
        if not valid_daily:
            raise DataSourceError(f"指数 {code} 未返回有效历史日线数据")
        payload = {
            **INDEX_MAP[code],
            "source": BaoStockClient.SOURCE_NAME,
            "adjustType": "指数原始点位（不复权）",
            "frequency": "1d",
            "daily": valid_daily,
            "warnings": warnings,
        }
        save_index_cache(code, payload)
        return payload

    if client is not None:
        return _run(client)
    with BaoStockClient() as c:
        return _run(c)


def fetch_and_cache_stock(
    code: str,
    years: int = DAILY_YEARS,
    intraday_days: int = INTRADAY_RECENT_DAYS,
    intraday_start: Optional[str] = None,
    intraday_end: Optional[str] = None,
    client: Optional[BaoStockClient] = None,
    incremental: bool = True,
) -> Dict[str, Any]:
    """
    拉取并缓存个股真实历史日线（前复权）+ 真实 5 分钟 K 线（前复权）。
    默认启用智能增量更新：若本地已有缓存，仅拉取最新 3~7 天增量数据并合并，1~3 秒即可完成。
    """
    if code not in STOCK_MAP:
        raise DataSourceError(f"未知股票代码: {code}")

    existing = load_stock_cache(code) or {}
    existing_daily: List[Dict[str, Any]] = list(existing.get("daily", [])) if incremental else []
    existing_intraday: Dict[str, List[Dict[str, Any]]] = dict(existing.get("intradayByDate", {}))

    end_dt = datetime.now()
    daily_end_str = end_dt.strftime("%Y-%m-%d")

    if existing_daily:
        last_daily_dt = datetime.strptime(existing_daily[-1]["date"], "%Y-%m-%d")
        daily_start_str = (last_daily_dt - timedelta(days=7)).strftime("%Y-%m-%d")
    else:
        daily_start_str = (end_dt - timedelta(days=365 * years + 15)).strftime("%Y-%m-%d")

    if intraday_start and intraday_end:
        m5_start_str = intraday_start
        m5_end_str = intraday_end
    elif incremental and existing_intraday:
        last_m5_date = max(existing_intraday.keys())
        last_m5_dt = datetime.strptime(last_m5_date, "%Y-%m-%d")
        m5_start_str = (last_m5_dt - timedelta(days=3)).strftime("%Y-%m-%d")
        m5_end_str = daily_end_str
    else:
        m5_start_str = (end_dt - timedelta(days=intraday_days)).strftime("%Y-%m-%d")
        m5_end_str = daily_end_str

    def _run(c: BaoStockClient):
        raw_daily = c.query_daily(code, daily_start_str, daily_end_str, is_index=False)
        new_daily, daily_warnings = validate_daily_bars(raw_daily)
        merged_daily_map = {b["date"]: b for b in existing_daily}
        for b in new_daily:
            merged_daily_map[b["date"]] = b
        valid_daily = sorted(merged_daily_map.values(), key=lambda x: x["date"])
        if not valid_daily:
            raise DataSourceError(f"股票 {code} 未返回有效历史日线数据")

        intraday_warnings: List[str] = []
        try:
            raw_5m = c.query_5m(code, m5_start_str, m5_end_str)
            new_by_date, m5_warnings = validate_intraday_bars(raw_5m)
            intraday_warnings.extend(m5_warnings)
            existing_intraday.update(new_by_date)
        except DataSourceError as exc:
            # 明确记录错误，绝不用假数据替代
            intraday_warnings.append(f"真实 5 分钟 K 线区间 ({m5_start_str}~{m5_end_str}) 获取失败：{exc}")

        payload = {
            **STOCK_MAP[code],
            "source": BaoStockClient.SOURCE_NAME,
            "adjustType": "前复权 (qfq)",
            "dailyFrequency": "1d",
            "intradayFrequency": "5m",
            "intradayLabel": "真实 5 分钟 K 线",
            "intradayNote": "BaoStock 免费开源接口提供真实 5 分钟 K 线（非 1 分钟/非逐笔，绝无插值补线）。",
            "daily": valid_daily,
            "intradayByDate": dict(sorted(existing_intraday.items())),
            "warnings": daily_warnings + intraday_warnings,
        }
        save_stock_cache(code, payload)
        return payload

    if client is not None:
        return _run(client)
    with BaoStockClient() as c:
        return _run(c)


def fetch_stock_intraday_range(
    code: str,
    start_date: str,
    end_date: str,
) -> Dict[str, Any]:
    """按需联网拉取某只股票指定历史区间的真实 5 分钟 K 线并合并进本地缓存。"""
    if code not in STOCK_MAP:
        raise DataSourceError(f"未知股票代码: {code}")

    existing = load_stock_cache(code)
    if not existing:
        return fetch_and_cache_stock(
            code,
            intraday_start=start_date,
            intraday_end=end_date,
        )

    with BaoStockClient() as c:
        raw_5m = c.query_5m(code, start_date, end_date)
        new_by_date, warnings = validate_intraday_bars(raw_5m)
        if not new_by_date:
            raise DataSourceError(
                f"{code} 在 {start_date} 至 {end_date} 未返回真实 5 分钟 K 线数据（可能为停牌、非交易日或数据源无该时段覆盖）。"
            )
        merged = dict(existing.get("intradayByDate", {}))
        merged.update(new_by_date)
        existing["intradayByDate"] = dict(sorted(merged.items()))
        existing["warnings"] = list(existing.get("warnings", [])) + warnings
        save_stock_cache(code, existing)
        return {
            "code": code,
            "fetchedDates": sorted(new_by_date.keys()),
            "totalIntradayDays": len(existing["intradayByDate"]),
            "warnings": warnings,
        }
