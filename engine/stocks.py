# -*- coding: utf-8 -*-
"""股市总览：全球主要指数快照。

数据源为东方财富公开行情接口（一次批量取 14 个指数），只做只读展示：
点位、涨跌、涨跌幅、交易状态和报价时间。接口失败时回退最近一次成功快照，
并明确标记 stale，不用旧数据冒充实时行情。
"""
from __future__ import annotations

import json
import os
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone

from .util import http_get, iso_bj, now_bj, safe_float

BJ = timezone(timedelta(hours=8))
CACHE_NAME = "stocks_cache.json"
CACHE_TTL_SECONDS = 30
FORCE_COOLDOWN_SECONDS = 10

# 14 个首批指数。secid 是东方财富批量行情接口的标识；code 是展示用代码。
GROUPS = [
    {
        "id": "cn", "name": "A 股", "market": "cn",
        "items": [
            {"secid": "1.000001", "code": "000001.SH", "name": "上证指数"},
            {"secid": "0.399001", "code": "399001.SZ", "name": "深证成指"},
            {"secid": "0.399006", "code": "399006.SZ", "name": "创业板指"},
            {"secid": "1.000300", "code": "000300.SH", "name": "沪深 300"},
            {"secid": "1.000688", "code": "000688.SH", "name": "科创 50"},
        ],
    },
    {
        "id": "hk", "name": "港股", "market": "hk",
        "items": [
            {"secid": "100.HSI", "code": "HSI", "name": "恒生指数"},
            {"secid": "124.HSTECH", "code": "HSTECH", "name": "恒生科技指数"},
        ],
    },
    {
        "id": "us", "name": "美股", "market": "us",
        "items": [
            {"secid": "100.DJIA", "code": "DJI", "name": "道琼斯工业平均"},
            {"secid": "100.NDX", "code": "IXIC", "name": "纳斯达克综合"},
            {"secid": "100.SPX", "code": "SPX", "name": "标普 500"},
        ],
    },
    {
        "id": "jp", "name": "日经", "market": "jp",
        "items": [
            {"secid": "100.N225", "code": "N225", "name": "日经 225"},
        ],
    },
    {
        "id": "eu", "name": "欧洲", "market": "eu",
        "items": [
            {"secid": "100.GDAXI", "code": "DAX", "name": "德国 DAX"},
            {"secid": "100.FTSE", "code": "FTSE", "name": "英国 FTSE 100"},
            {"secid": "100.FCHI", "code": "CAC", "name": "法国 CAC 40"},
        ],
    },
]

SECIDS = ",".join(item["secid"] for group in GROUPS for item in group["items"])
FIELDS = "f1,f2,f3,f4,f12,f13,f14,f15,f16,f17,f18,f124"
API_URL = ("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2"
           "&fields=" + FIELDS + "&secids=" + SECIDS)
HEADERS = {"Referer": "https://quote.eastmoney.com/", "User-Agent": "GoldDesk/1.0"}

KLINE_URL = ("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=%s"
             "&klt=101&fqt=1&lmt=%d&end=20500101"
             "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f53")
CHART_PERIODS = {
    "1m": ("近 1 个月", 26),
    "3m": ("近 3 个月", 70),
    "6m": ("近 6 个月", 130),
    "1y": ("近 1 年", 260),
    "5y": ("近 5 年", 1300),
}
CHART_CACHE_TTL = 600
INSIGHT_CACHE_TTL = 900
CHART_COLORS = [
    "#D33A3A", "#E07A2F", "#B34A7A", "#7E57C2", "#4A6FD6",
    "#2F8FD0", "#00A0A8", "#7A8B3A", "#B08A00", "#2E9D6F",
    "#5B8FF9", "#C05A5A", "#6B7A8F", "#9C6ADE",
]

_LOCK = threading.Lock()
_CACHE = {
    "loaded": False,
    "payload": None,
    "mono": 0.0,
    "last_force": 0.0,
}
_CHART_LOCK = threading.Lock()
_CHART_CACHE = {"loaded": False, "periods": {}}
_INSIGHT_LOCK = threading.Lock()
_INSIGHT_CACHE = {"loaded": False, "payload": None, "mono": 0.0}


def _cache_path(data_dir: str) -> str:
    return os.path.join(data_dir, CACHE_NAME)


def _load_disk(data_dir: str) -> dict | None:
    try:
        with open(_cache_path(data_dir), "r", encoding="utf-8") as f:
            obj = json.load(f)
        payload = obj.get("payload") if isinstance(obj, dict) else None
        return payload if isinstance(payload, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _save_disk(data_dir: str, payload: dict):
    path = _cache_path(data_dir)
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"payload": payload}, f, ensure_ascii=False, default=str)
        os.replace(tmp, path)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass


def _session_status(market: str, now: datetime) -> tuple[str, str]:
    """按北京时间粗略判断交易状态；周末和法定节假日统一按休市展示。"""
    hm = now.hour * 60 + now.minute
    if now.weekday() >= 5:
        return "closed", "休市"
    if market == "cn":
        if 9 * 60 + 15 <= hm < 9 * 60 + 30:
            return "auction", "集合竞价"
        if 9 * 60 + 30 <= hm <= 11 * 60 + 30 or 13 * 60 <= hm <= 15 * 60:
            return "trading", "交易中"
        if 11 * 60 + 30 < hm < 13 * 60:
            return "lunch", "午间休市"
        return ("pre", "未开盘") if hm < 9 * 60 + 15 else ("closed", "已收盘")
    if market == "hk":
        if 9 * 60 + 30 <= hm <= 12 * 60 or 13 * 60 <= hm <= 16 * 60:
            return "trading", "交易中"
        if 12 * 60 < hm < 13 * 60:
            return "lunch", "午间休市"
        return ("pre", "未开盘") if hm < 9 * 60 + 30 else ("closed", "已收盘")
    if market == "us":
        # 美股夏令时/冬令时切换用宽窗口处理，再以报价新鲜度校正。
        if hm >= 22 * 60 + 30 or hm <= 5 * 60:
            return "trading", "交易中"
        if 16 * 60 <= hm < 22 * 60 + 30:
            return "pre", "盘前"
        if 5 * 60 < hm <= 9 * 60:
            return "post", "盘后"
        return "closed", "已收盘"
    if market == "jp":
        if 8 * 60 <= hm <= 10 * 60 + 30 or 11 * 60 + 30 <= hm <= 14 * 60:
            return "trading", "交易中"
        if 10 * 60 + 30 < hm < 11 * 60 + 30:
            return "lunch", "午间休市"
        return ("pre", "未开盘") if hm < 8 * 60 else ("closed", "已收盘")
    if market == "eu":
        if 15 * 60 <= hm <= 23 * 60 + 30:
            return "trading", "交易中"
        return ("pre", "未开盘") if hm < 15 * 60 else ("closed", "已收盘")
    return "closed", "已收盘"


def _quote_time(row: dict) -> tuple[str, datetime | None]:
    ts = safe_float(row.get("f124"))
    if ts is None or ts <= 0:
        return "", None
    try:
        dt = datetime.fromtimestamp(ts, BJ)
        return dt.isoformat(timespec="seconds"), dt
    except (OverflowError, OSError, ValueError):
        return "", None


def _item_from_row(meta: dict, row: dict, market: str, now: datetime) -> dict:
    price = safe_float(row.get("f2"))
    prev = safe_float(row.get("f18"))
    chg = safe_float(row.get("f4"))
    pct = safe_float(row.get("f3"))
    if chg is None and price is not None and prev not in (None, 0):
        chg = price - prev
    if pct is None and price is not None and prev not in (None, 0):
        pct = (price - prev) / prev * 100
    qt, qdt = _quote_time(row)
    status, status_cn = _session_status(market, now)
    if status == "trading" and qdt is not None:
        age = (now - qdt).total_seconds()
        if age > 15 * 60:
            status, status_cn = "delayed", "数据延迟"
    if price is None:
        status, status_cn = "unavailable", "暂无数据"
    return {
        "secid": meta["secid"],
        "code": meta["code"],
        "name": meta["name"],
        "price": price,
        "prev_close": prev,
        "change": chg,
        "change_pct": pct,
        "quote_time": qt,
        "quote_ts": safe_float(row.get("f124")),
        "status": status,
        "status_cn": status_cn,
        "source": "东方财富",
        "stale": False,
    }


def _placeholder(meta: dict, market: str, now: datetime, note: str = "源未返回该指数") -> dict:
    status, status_cn = _session_status(market, now)
    return {
        "secid": meta["secid"], "code": meta["code"], "name": meta["name"],
        "price": None, "prev_close": None, "change": None, "change_pct": None,
        "quote_time": "", "quote_ts": None,
        "status": "unavailable", "status_cn": "暂无数据",
        "source": "东方财富", "stale": True, "error": note,
    }


def _payload_from_rows(diff: list, fetched_at: str, now: datetime, errors: list) -> dict:
    by_code = {}
    for row in diff:
        if not isinstance(row, dict):
            continue
        code = str(row.get("f12") or "").strip().upper()
        if code:
            by_code[code] = row
    groups = []
    up = down = flat = 0
    for group in GROUPS:
        items = []
        for meta in group["items"]:
            row = by_code.get(meta["code"].split(".")[0].upper())
            # 东方财富 f12 对 A 股返回六位代码，对海外指数返回指数简称。
            if row is None:
                row = by_code.get(meta["secid"].split(".")[-1].upper())
            if row is None and meta["secid"].startswith(("1.", "0.")):
                row = by_code.get(meta["secid"].split(".")[-1].upper())
            if row is None:
                items.append(_placeholder(meta, group["market"], now, "源未返回该指数"))
                errors.append("%s 未返回" % meta["name"])
                continue
            item = _item_from_row(meta, row, group["market"], now)
            items.append(item)
            if item["change_pct"] is None:
                flat += 1
            elif item["change_pct"] > 0:
                up += 1
            elif item["change_pct"] < 0:
                down += 1
            else:
                flat += 1
        groups.append({"id": group["id"], "name": group["name"], "items": items})
    return {
        "ok": True,
        "as_of": fetched_at,
        "fetched_at": fetched_at,
        "source": "东方财富",
        "stale": False,
        "cached": False,
        "summary": {"up": up, "down": down, "flat": flat, "total": up + down + flat},
        "groups": groups,
        "errors": errors,
    }


def _fetch_live() -> dict:
    status, text, _ = http_get(API_URL, timeout=8, headers=HEADERS)
    if status != 200:
        raise RuntimeError("HTTP %s" % status)
    obj = json.loads(text)
    data = obj.get("data") if isinstance(obj, dict) else None
    diff = (data or {}).get("diff") or []
    if not isinstance(diff, list) or not diff:
        raise RuntimeError("行情响应为空")
    if len(diff) < len(SECIDS.split(",")):
        # 部分指数缺失仍可展示，但记录缺口；完全为空才报错。
        missing = len(SECIDS.split(",")) - len(diff)
        return _payload_from_rows(diff, iso_bj(), now_bj(), ["源少返回 %d 个指数" % missing])
    return _payload_from_rows(diff, iso_bj(), now_bj(), [])


def _flatten(payload: dict | None) -> dict:
    out = {}
    for group in (payload or {}).get("groups", []) or []:
        for item in group.get("items", []) or []:
            if item.get("code"):
                out[item["code"]] = item
    return out


def _fallback_payload(old: dict, errors: list) -> dict:
    copy = json.loads(json.dumps(old, ensure_ascii=False, default=str))
    copy["ok"] = True
    copy["stale"] = True
    copy["cached"] = True
    copy["message"] = "行情源暂不可用，展示上次成功数据"
    copy["errors"] = (copy.get("errors") or []) + errors
    for group in copy.get("groups", []):
        for item in group.get("items", []):
            item["stale"] = True
    return copy


def overview(data_dir: str, force: bool = False) -> dict:
    """返回股市总览快照。force=True 时绕过热缓存，但 10 秒内不重复打源。"""
    global _CACHE
    with _LOCK:
        if not _CACHE["loaded"]:
            _CACHE["payload"] = _load_disk(data_dir)
            _CACHE["loaded"] = True
        now_mono = time.monotonic()
        old = _CACHE.get("payload")
        cached_fresh = old and (now_mono - float(_CACHE.get("mono") or 0) < CACHE_TTL_SECONDS)
        if cached_fresh and not force:
            return json.loads(json.dumps(old, ensure_ascii=False, default=str))
        if force and now_mono - float(_CACHE.get("last_force") or 0) < FORCE_COOLDOWN_SECONDS and old:
            copy = json.loads(json.dumps(old, ensure_ascii=False, default=str))
            copy["message"] = "刚刷新过，请稍后再试"
            return copy
        _CACHE["last_force"] = now_mono
        try:
            live = _fetch_live()
            # 成功时保留上次缺失项，避免局部失败把整张卡变空。
            old_by_code = _flatten(old)
            for group in live.get("groups", []):
                for item in group.get("items", []):
                    if item.get("price") is None and item.get("code") in old_by_code:
                        prev_item = old_by_code[item["code"]]
                        item.update({k: prev_item.get(k) for k in (
                            "price", "prev_close", "change", "change_pct", "quote_time",
                            "quote_ts", "status", "status_cn", "source")})
                        item["stale"] = True
                        item["error"] = "本次未更新，展示上次数据"
            _CACHE["payload"] = live
            _CACHE["mono"] = now_mono
            _save_disk(data_dir, live)
            return live
        except Exception as e:
            errors = ["%s: %s" % (type(e).__name__, str(e)[:140])]
            if old:
                old["stale"] = True
                return _fallback_payload(old, errors)
            return {
                "ok": False, "as_of": "", "fetched_at": "",
                "source": "东方财富", "stale": True, "cached": False,
                "summary": {"up": 0, "down": 0, "flat": 0, "total": 0},
                "groups": [], "errors": errors,
                "message": "行情源暂不可用，请稍后重试",
            }


# ---------------- 多指数走势图 ----------------

def _chart_cache_path(data_dir: str) -> str:
    return os.path.join(data_dir, "stocks_chart_cache.json")


def _load_chart_disk(data_dir: str) -> dict:
    try:
        with open(_chart_cache_path(data_dir), "r", encoding="utf-8") as f:
            obj = json.load(f)
        periods = obj.get("periods") if isinstance(obj, dict) else None
        return periods if isinstance(periods, dict) else {}
    except (OSError, ValueError, TypeError):
        return {}


def _save_chart_disk(data_dir: str, periods: dict):
    path = _chart_cache_path(data_dir)
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"periods": periods}, f, ensure_ascii=False, default=str)
        os.replace(tmp, path)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass


def _meta_list() -> list:
    out = []
    for group in GROUPS:
        for item in group["items"]:
            meta = dict(item)
            meta["group"] = group["name"]
            meta["group_id"] = group["id"]
            meta["color"] = CHART_COLORS[len(out) % len(CHART_COLORS)]
            out.append(meta)
    return out


def _kline_points(meta: dict, lmt: int) -> list:
    url = KLINE_URL % (meta["secid"], lmt)
    status, text, _ = http_get(url, timeout=8, headers=HEADERS)
    if status != 200:
        raise RuntimeError("HTTP %s" % status)
    obj = json.loads(text)
    data = (obj.get("data") if isinstance(obj, dict) else None) or {}
    lines = data.get("klines") or []
    points = []
    for line in lines:
        parts = str(line).split(",")
        if len(parts) < 2:
            continue
        close = safe_float(parts[1])
        if close is None or close <= 0:
            continue
        points.append((parts[0], close))
    return points


def _series_from_points(meta: dict, points: list, dates: list) -> dict:
    if not points:
        return {"code": meta["code"], "name": meta["name"], "group": meta["group"],
                "group_id": meta["group_id"], "color": meta["color"], "values": []}
    base = points[0][1]
    by_date = {d: round((c / base - 1) * 100, 2) for d, c in points}
    vals = []
    last = None
    for d in dates:
        if d in by_date:
            last = by_date[d]
        vals.append(last)
    return {"code": meta["code"], "name": meta["name"], "group": meta["group"],
            "group_id": meta["group_id"], "color": meta["color"], "values": vals,
            "period_pct": round((points[-1][1] / base - 1) * 100, 2),
            "first_date": points[0][0], "last_date": points[-1][0]}


def _fetch_chart_period(period: str) -> dict:
    label, lmt = CHART_PERIODS[period]
    metas = _meta_list()
    raw = {}
    errors = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(_kline_points, m, lmt): m for m in metas}
        for fut in as_completed(futs):
            meta = futs[fut]
            try:
                pts = fut.result()
                if not pts:
                    errors.append("%s 无日 K 数据" % meta["name"])
                else:
                    raw[meta["code"]] = pts
            except Exception as e:
                errors.append("%s: %s" % (meta["name"], str(e)[:100]))
    dates = sorted({d for pts in raw.values() for d, _ in pts})
    if not dates:
        raise RuntimeError("未取到任何指数日 K 数据")
    series = [_series_from_points(m, raw.get(m["code"], []), dates) for m in metas]
    lasts = [s.get("period_pct") for s in series if s.get("period_pct") is not None]
    stats = {"total": len(series), "up": 0, "down": 0, "flat": 0,
             "median_pct": None, "best": None, "worst": None}
    if lasts:
        stats["median_pct"] = round(statistics.median(lasts), 2)
        for s in series:
            p = s.get("period_pct")
            if p is None:
                continue
            if p > 0:
                stats["up"] += 1
            elif p < 0:
                stats["down"] += 1
            else:
                stats["flat"] += 1
        best = max(series, key=lambda s: (s.get("period_pct") is not None,
                                          s.get("period_pct") or -999))
        worst = min(series, key=lambda s: (s.get("period_pct") is not None,
                                           s.get("period_pct") or 999))
        stats["best"] = {"code": best["code"], "name": best["name"],
                         "pct": best.get("period_pct")}
        stats["worst"] = {"code": worst["code"], "name": worst["name"],
                          "pct": worst.get("period_pct")}
    return {
        "ok": True,
        "period": period,
        "title": "全球主要指数 · " + label,
        "unit": "%",
        "source": "东方财富",
        "fetched_at": iso_bj(),
        "dates": dates,
        "series": series,
        "stats": stats,
        "errors": errors,
        "note": "以区间首个有效交易日为 0% 归一化对比；缺失交易日沿用上一有效值。",
    }


def chart(data_dir: str, period: str = "6m", force: bool = False) -> dict:
    global _CHART_CACHE
    if period not in CHART_PERIODS:
        return {"ok": False, "message": "不支持的周期：%s" % period}
    with _CHART_LOCK:
        if not _CHART_CACHE["loaded"]:
            _CHART_CACHE["periods"] = _load_chart_disk(data_dir)
            _CHART_CACHE["loaded"] = True
        cached = _CHART_CACHE["periods"].get(period) or {}
        payload = cached.get("payload")
        age = time.time() - float(cached.get("at") or 0)
        if payload and not force and age < CHART_CACHE_TTL:
            return json.loads(json.dumps(payload, ensure_ascii=False, default=str))
        try:
            fresh = _fetch_chart_period(period)
            _CHART_CACHE["periods"][period] = {"payload": fresh, "at": time.time()}
            _save_chart_disk(data_dir, _CHART_CACHE["periods"])
            return fresh
        except Exception as e:
            if payload:
                copy = json.loads(json.dumps(payload, ensure_ascii=False, default=str))
                copy["stale"] = True
                copy["cached"] = True
                copy["message"] = "走势更新失败，展示上次数据"
                copy["errors"] = (copy.get("errors") or []) + ["%s: %s" % (type(e).__name__, str(e)[:120])]
                return copy
            return {"ok": False, "period": period, "series": [], "dates": [],
                    "message": "走势数据暂不可用", "errors": [str(e)[:160]]}


# ---------------- 长期建议与 AI 研判 ----------------

def _insight_cache_path(data_dir: str) -> str:
    return os.path.join(data_dir, "stocks_insight_cache.json")


def _load_insight_disk(data_dir: str) -> tuple[dict | None, float]:
    try:
        with open(_insight_cache_path(data_dir), "r", encoding="utf-8") as f:
            obj = json.load(f)
        return obj.get("payload"), float(obj.get("at") or 0)
    except (OSError, ValueError, TypeError):
        return None, 0.0


def _save_insight_disk(data_dir: str, payload: dict):
    path = _insight_cache_path(data_dir)
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"payload": payload, "at": time.time()}, f, ensure_ascii=False, default=str)
        os.replace(tmp, path)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass


def _stock_metrics(overview: dict, chart_data: dict, news: list) -> dict:
    items = [i for g in (overview.get("groups") or []) for i in (g.get("items") or [])]
    pcts = [i.get("change_pct") for i in items if i.get("change_pct") is not None]
    series = chart_data.get("series") or []
    period_pcts = [s.get("period_pct") for s in series if s.get("period_pct") is not None]
    best = max(series, key=lambda s: (s.get("period_pct") is not None, s.get("period_pct") or -999), default=None)
    worst = min(series, key=lambda s: (s.get("period_pct") is not None, s.get("period_pct") or 999), default=None)
    regions = []
    by_group = {}
    for s in series:
        p = s.get("period_pct")
        if p is None:
            continue
        by_group.setdefault(s.get("group_id") or "other", {
            "id": s.get("group_id") or "other", "name": s.get("group") or "其他", "pcts": []})["pcts"].append(p)
    for g in by_group.values():
        regions.append({"id": g["id"], "name": g["name"],
                        "median_pct": round(statistics.median(g["pcts"]), 2),
                        "count": len(g["pcts"])})
    regions.sort(key=lambda x: x["median_pct"], reverse=True)
    return {
        "total": len(items),
        "day_up": sum(1 for p in pcts if p > 0),
        "day_down": sum(1 for p in pcts if p < 0),
        "day_flat": sum(1 for p in pcts if p == 0),
        "day_avg": round(sum(pcts) / len(pcts), 2) if pcts else None,
        "period_up": sum(1 for p in period_pcts if p > 0),
        "period_down": sum(1 for p in period_pcts if p < 0),
        "period_median": round(statistics.median(period_pcts), 2) if period_pcts else None,
        "period_best": {"name": best.get("name"), "pct": best.get("period_pct")} if best else None,
        "period_worst": {"name": worst.get("name"), "pct": worst.get("period_pct")} if worst else None,
        "regions": regions,
        "news_total": len(news),
        "news_titles": [str(n.get("title") or "")[:80] for n in (news or [])[:6] if n.get("title")],
        "chart_period": chart_data.get("period", "6m"),
    }


def _relative_market(metrics: dict) -> dict:
    """从区域中位数里给出「相对占优市场」，只在区域之间做相对比较。"""
    regions = metrics.get("regions") or []
    if not regions:
        return {"preferred_markets": [], "relative_view": "中性",
                "basis": "区域样本不足，暂不做相对强弱判断。"}
    top = regions[:2]
    lead = top[0]
    if lead["median_pct"] > 1:
        view = "相对占优"
    elif lead["median_pct"] > -1:
        view = "中性"
    else:
        view = "相对谨慎"
    basis = "近 6 个月区域中位数：" + "；".join(
        "%s %+.2f%%" % (x["name"], x["median_pct"]) for x in regions) + "。"
    return {"preferred_markets": top, "relative_view": view, "basis": basis}


def _rule_insight(metrics: dict, news: list) -> dict:
    avg = metrics.get("day_avg")
    med = metrics.get("period_median")
    breadth = "%d 涨 / %d 跌" % (metrics.get("day_up", 0), metrics.get("day_down", 0))
    if med is None:
        stance, direction = "中性", "unclear"
        long_summary = "区间样本不足，暂以观察为主，不做方向性判断。"
    elif med >= 8:
        stance, direction = "偏强", "bullish"
        long_summary = "近 6 个月主要指数整体偏强，但已累计一段涨幅，长期配置更宜分批而不是追涨。"
    elif med <= -8:
        stance, direction = "偏弱", "bearish"
        long_summary = "近 6 个月主要指数整体偏弱，长期配置应控制节奏、保留现金，等待趋势稳定。"
    else:
        stance, direction = "中性", "unclear"
        long_summary = "近 6 个月主要指数涨跌分化、整体中性，长期配置以分散和定期投入为主。"
    day_txt = ("今日 %s，平均涨跌 %s%%。" % (breadth, ("%+.2f" % avg) if avg is not None else "—"))
    period_txt = ("近 6 个月中位数 %s%%，%d 个指数上涨、%d 个下跌。" %
                  (("%+.2f" % med) if med is not None else "—",
                   metrics.get("period_up", 0), metrics.get("period_down", 0)))
    best = metrics.get("period_best") or {}
    worst = metrics.get("period_worst") or {}
    reasons = [
        day_txt,
        period_txt,
        ("区间领涨：%s %s%%；领跌：%s %s%%。" %
         (best.get("name") or "—", ("%+.2f" % best.get("pct")) if best.get("pct") is not None else "—",
          worst.get("name") or "—", ("%+.2f" % worst.get("pct")) if worst.get("pct") is not None else "—")),
    ]
    if metrics.get("news_total"):
        reasons.append("输入新闻样本 %d 条，标题见下方「最新要闻」。" % metrics["news_total"])
    news_titles = metrics.get("news_titles") or []
    ai_view = {
        "tone": "偏强" if (avg is not None and avg > 1) else ("偏弱" if (avg is not None and avg < -1) else "分化"),
        "direction": direction,
        "short": {"title": "短期研判 · 1–3 日", "text": day_txt + " 短线情绪偏" +
                  ("强" if (avg is not None and avg > 1) else ("弱" if (avg is not None and avg < -1) else "分化")) +
                  "，不把单日涨跌当作长期方向。"},
        "mid": {"title": "中长期研判 · 1–6 月", "text": period_txt + " " + long_summary},
        "risks": [
            "全球指数同步上涨时，区域集中度与汇率波动会放大回撤。",
            "行情为公开接口快照，可能延迟；周末与节假日按休市展示。",
        ],
        "watch": news_titles[:3] if news_titles else ["国际利率与地缘新闻", "主要经济体通胀与就业数据"],
        "available": False,
        "source": "本地规则",
        "reason": "AI 暂不可用，以下为基于区间走势与新闻标题的本地规则研判。",
    }
    return {
        "ok": True,
        "generated_at": iso_bj(),
        "available": False,
        "source": "本地规则",
        "relative_market": _relative_market(metrics),
        "long_term": {
            "stance": stance, "direction": direction, "horizon": "6–12 个月",
            "summary": long_summary,
            "basis": "依据 14 个主要指数近 6 个月区间走势与 %d 条最新要闻。" % metrics.get("news_total", 0),
            "reasons": reasons,
            "actions": [
                "长期配置以宽基指数分散、分批投入为主，不因单日大涨追高。",
                "若区间回撤扩大，优先降低高波动市场权重，保留现金与再平衡空间。",
                "把国际利率、地缘与贸易新闻作为观察变量，不把新闻标题直接当作买卖信号。",
            ],
        },
        "ai_view": ai_view,
        "metrics": metrics,
    }


def _ai_insight(metrics: dict, news: list, ai) -> tuple[dict | None, str]:
    if ai is None:
        return None, "未接入 AI 服务"
    system = (
        "你是全球股市信息分析助手。只依据用户提供的指数区间走势、当日涨跌和新闻标题，"
        "输出严格 JSON，不要 markdown。不得编造未给出的事件，不得给出具体买卖点位或仓位比例。"
        "长期建议只做条件化、分散化、风险提示。JSON 结构："
        '{"long_term":{"stance":"偏强|中性|偏弱","direction":"bullish|bearish|unclear",'
        '"summary":"80字内","basis":"40字内","reasons":["..."],"actions":["..."]},'
        '"ai_view":{"tone":"偏强|分化|偏弱","direction":"bullish|bearish|unclear",'
        '"short":{"title":"短期研判 · 1–3 日","text":"60字内"},'
        '"mid":{"title":"中长期研判 · 1–6 月","text":"80字内"},'
        '"risks":["..."],"watch":["..."]},'
        '"relative_market":{"preferred_markets":[{"id":"cn|hk|us|jp|eu","name":"A股|港股|美股|日经|欧洲",'
        '"median_pct":0}],"relative_view":"相对占优|中性|相对谨慎","basis":"80字内"}}'
    )
    user = json.dumps({
        "metrics": metrics,
        "news": [{"title": n.get("title"), "source": n.get("source"),
                  "published_at": n.get("published_at_local") or n.get("published_at")}
                 for n in (news or [])[:8]],
        "constraints": {"not_investment_advice": True, "no_price_targets": True},
    }, ensure_ascii=False)
    try:
        res = ai.summarize(system, user, max_tokens=1100)
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, str(e)[:140])
    if not res.get("ok"):
        return None, res.get("reason") or "AI 调用失败"
    text = str(res.get("text") or "").strip()
    text = text.replace("```json", "").replace("```", "").strip()
    try:
        data = json.loads(text)
    except Exception:
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            try:
                data = json.loads(text[start:end + 1])
            except Exception:
                return None, "AI 返回不是合法 JSON"
        else:
            return None, "AI 返回不是合法 JSON"
    if not isinstance(data, dict):
        return None, "AI 返回结构异常"
    return data, ""


def _merge_ai_insight(rule: dict, ai_data: dict, reason: str) -> dict:
    out = json.loads(json.dumps(rule, ensure_ascii=False))
    lt = ai_data.get("long_term") if isinstance(ai_data.get("long_term"), dict) else {}
    av = ai_data.get("ai_view") if isinstance(ai_data.get("ai_view"), dict) else {}
    for key in ("stance", "direction", "summary", "basis"):
        if isinstance(lt.get(key), str) and lt[key].strip():
            out["long_term"][key] = lt[key].strip()[:300]
    for key in ("reasons", "actions"):
        if isinstance(lt.get(key), list):
            vals = [str(x).strip()[:160] for x in lt[key] if str(x).strip()]
            if vals:
                out["long_term"][key] = vals[:4]
    for key in ("tone", "direction"):
        if isinstance(av.get(key), str) and av[key].strip():
            out["ai_view"][key] = av[key].strip()[:40]
    for key in ("short", "mid"):
        if isinstance(av.get(key), dict):
            for sub in ("title", "text"):
                if isinstance(av[key].get(sub), str) and av[key][sub].strip():
                    out["ai_view"].setdefault(key, {})[sub] = av[key][sub].strip()[:220]
    for key in ("risks", "watch"):
        if isinstance(av.get(key), list):
            vals = [str(x).strip()[:160] for x in av[key] if str(x).strip()]
            if vals:
                out["ai_view"][key] = vals[:4]
    # 相对占优市场由近 6 个月区域中位数排序决定，AI 只做解释，不得改写排序结果。
    # 否则 AI 可能凭单日新闻把日经替换成美股，导致同一份研判里的规则与结论不一致。
    out["available"] = True
    out["source"] = "DeepSeek"
    out["reason"] = reason
    out["ai_view"]["available"] = True
    out["ai_view"]["source"] = "DeepSeek"
    out["ai_view"]["reason"] = ""
    return out


def insight(data_dir: str, overview: dict, chart_data: dict, news: list,
            ai=None, force: bool = False) -> dict:
    global _INSIGHT_CACHE
    with _INSIGHT_LOCK:
        if not _INSIGHT_CACHE["loaded"]:
            payload, at = _load_insight_disk(data_dir)
            _INSIGHT_CACHE["payload"] = payload
            _INSIGHT_CACHE["mono"] = at
            _INSIGHT_CACHE["loaded"] = True
        age = time.time() - float(_INSIGHT_CACHE.get("mono") or 0)
        if _INSIGHT_CACHE.get("payload") and not force and age < INSIGHT_CACHE_TTL \
                and (_INSIGHT_CACHE["payload"] or {}).get("relative_market"):
            return _INSIGHT_CACHE["payload"]
        metrics = _stock_metrics(overview, chart_data, news)
        rule = _rule_insight(metrics, news)
        ai_data, why = _ai_insight(metrics, news, ai)
        if ai_data:
            result = _merge_ai_insight(rule, ai_data, "DeepSeek 生成")
        else:
            result = rule
            result["ai_view"]["reason"] = "AI 暂不可用：%s；已展示本地规则研判。" % (why or "未知原因")
        _INSIGHT_CACHE["payload"] = result
        _INSIGHT_CACHE["mono"] = time.time()
        _save_insight_disk(data_dir, result)
        return result
