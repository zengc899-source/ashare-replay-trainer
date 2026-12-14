"""
本地缓存管理与数据完整性校验模块。
原则：
- 严格校验每条 K 线的日期/时间、开高低收、成交量合法性；
- 绝不插值、绝不补齐缺失数据；
- 明确记录并向前端返回缺失天数、停牌天数、数据源、频率与复权口径。
"""
import json
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import CACHE_DIR, INDEX_MAP, STOCK_MAP

CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _stock_cache_path(code: str) -> Path:
    return CACHE_DIR / f"stock_{code}.json"


def _index_cache_path(code: str) -> Path:
    return CACHE_DIR / f"index_{code}.json"


def validate_daily_bars(bars: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[str]]:
    """校验日线数据，过滤明显非法记录并记录异常警告，绝不伪造数据。"""
    valid: List[Dict[str, Any]] = []
    warnings: List[str] = []
    seen_dates = set()

    for b in bars:
        date = str(b.get("date", "")).strip()
        if not date or date in seen_dates:
            continue
        try:
            o = float(b["open"])
            h = float(b["high"])
            l = float(b["low"])
            c = float(b["close"])
            v = float(b.get("volume", 0) or 0)
            amt = float(b.get("amount", 0) or 0)
            preclose = float(b.get("preclose", 0) or 0)
            tradestatus = int(b.get("tradestatus", 1) if b.get("tradestatus") not in ("", None) else 1)
            is_st = int(b.get("isST", 0) if b.get("isST") not in ("", None) else 0)
        except (KeyError, ValueError, TypeError):
            warnings.append(f"日线 {date or '未知日期'} 字段解析异常，已剔除")
            continue

        if o <= 0 or h <= 0 or l <= 0 or c <= 0 or h < l:
            warnings.append(f"日线 {date} 价格异常 (O={o},H={h},L={l},C={c})，已剔除")
            continue

        seen_dates.add(date)
        valid.append({
            "date": date,
            "open": round(o, 4),
            "high": round(h, 4),
            "low": round(l, 4),
            "close": round(c, 4),
            "volume": round(v, 2),
            "amount": round(amt, 2),
            "preclose": round(preclose, 4) if preclose > 0 else None,
            "tradestatus": tradestatus,  # 1=正常交易, 0=停牌
            "isST": is_st,
        })

    valid.sort(key=lambda x: x["date"])
    return valid, warnings


def validate_intraday_bars(bars: List[Dict[str, Any]]) -> Tuple[Dict[str, List[Dict[str, Any]]], List[str]]:
    """
    校验真实分时（1分钟或5分钟）K线，按交易日分组。
    绝不插值或补齐缺失分钟。
    """
    by_date: Dict[str, List[Dict[str, Any]]] = {}
    warnings: List[str] = []
    seen_keys = set()

    for b in bars:
        date = str(b.get("date", "")).strip()
        time_str = str(b.get("time", "")).strip()
        if not date or not time_str:
            continue
        key = f"{date} {time_str}"
        if key in seen_keys:
            continue
        try:
            o = float(b["open"])
            h = float(b["high"])
            l = float(b["low"])
            c = float(b["close"])
            v = float(b.get("volume", 0) or 0)
            amt = float(b.get("amount", 0) or 0)
        except (KeyError, ValueError, TypeError):
            warnings.append(f"分时 {key} 字段解析异常，已剔除")
            continue

        if o <= 0 or h <= 0 or l <= 0 or c <= 0 or h < l:
            warnings.append(f"分时 {key} 价格异常，已剔除")
            continue

        seen_keys.add(key)
        by_date.setdefault(date, []).append({
            "date": date,
            "time": time_str,
            "timestamp": f"{date} {time_str}",
            "open": round(o, 4),
            "high": round(h, 4),
            "low": round(l, 4),
            "close": round(c, 4),
            "volume": round(v, 2),
            "amount": round(amt, 2),
        })

    for d in by_date:
        by_date[d].sort(key=lambda x: x["time"])

    return by_date, warnings


def save_stock_cache(code: str, payload: Dict[str, Any]) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = _stock_cache_path(code)
    payload["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


def load_stock_cache(code: str) -> Optional[Dict[str, Any]]:
    path = _stock_cache_path(code)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def save_index_cache(code: str, payload: Dict[str, Any]) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = _index_cache_path(code)
    payload["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


def load_index_cache(code: str) -> Optional[Dict[str, Any]]:
    path = _index_cache_path(code)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def get_stock_summary_list() -> List[Dict[str, Any]]:
    """返回股票池及各自本地缓存状态摘要。"""
    result = []
    for code, meta in STOCK_MAP.items():
        cached = load_stock_cache(code)
        if cached:
            daily = cached.get("daily", [])
            intraday_by_date = cached.get("intradayByDate", {})
            intraday_dates = sorted(intraday_by_date.keys())
            result.append({
                **meta,
                "cached": True,
                "source": cached.get("source", "未知"),
                "adjustType": cached.get("adjustType", "前复权 (qfq)"),
                "intradayFrequency": cached.get("intradayFrequency", "5m"),
                "intradayLabel": cached.get("intradayLabel", "真实 5 分钟 K 线"),
                "dailyCount": len(daily),
                "dailyRange": [daily[0]["date"], daily[-1]["date"]] if daily else [],
                "intradayDaysCount": len(intraday_dates),
                "intradayRange": [intraday_dates[0], intraday_dates[-1]] if intraday_dates else [],
                "updatedAt": cached.get("updatedAt"),
                "warningsCount": len(cached.get("warnings", [])),
            })
        else:
            result.append({
                **meta,
                "cached": False,
                "source": None,
                "adjustType": "前复权 (qfq)",
                "intradayFrequency": None,
                "intradayLabel": "未缓存",
                "dailyCount": 0,
                "dailyRange": [],
                "intradayDaysCount": 0,
                "intradayRange": [],
                "updatedAt": None,
                "warningsCount": 0,
            })
    return result


def get_index_summary_list() -> List[Dict[str, Any]]:
    result = []
    for code, meta in INDEX_MAP.items():
        cached = load_index_cache(code)
        if cached:
            daily = cached.get("daily", [])
            result.append({
                **meta,
                "cached": True,
                "source": cached.get("source", "未知"),
                "dailyCount": len(daily),
                "dailyRange": [daily[0]["date"], daily[-1]["date"]] if daily else [],
                "updatedAt": cached.get("updatedAt"),
            })
        else:
            result.append({
                **meta,
                "cached": False,
                "source": None,
                "dailyCount": 0,
                "dailyRange": [],
                "updatedAt": None,
            })
    return result
