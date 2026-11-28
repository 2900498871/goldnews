# -*- coding: utf-8 -*-
"""工具中心：只允许打开目录里登记过的联网工具，前端不能传任意 URL。"""
from __future__ import annotations

import json
import os
import socket
import urllib.parse

# 需求文档 V1.5 的联网白名单；子域也放行，其余一律拒绝。
ALLOWED_DOMAINS = ("tools.likaijian.com", "youronlinetools.com", "toolwa.com", "chaxun.org", "aichatproxy.com")


def _catalog_path(ui_dir: str) -> str:
    return os.path.join(ui_dir, "tools-catalog.json")


def catalog(ui_dir: str) -> dict:
    with open(_catalog_path(ui_dir), "r", encoding="utf-8") as f:
        return json.load(f)


def _find_web_tool(ui_dir: str, tool_id: str) -> dict | None:
    tool_id = str(tool_id or "").strip()
    if not tool_id:
        return None
    for item in catalog(ui_dir).get("tools") or []:
        if item.get("id") == tool_id and not item.get("offline", True):
            return item
    return None


def _safe_url(raw: str) -> str | None:
    try:
        u = urllib.parse.urlsplit(str(raw or "").strip())
    except Exception:
        return None
    if u.scheme != "https" or not u.hostname:
        return None
    host = u.hostname.lower().rstrip(".")
    if any(host == d or host.endswith("." + d) for d in ALLOWED_DOMAINS):
        return urllib.parse.urlunsplit(("https", u.netloc, u.path or "/", u.query, ""))
    return None


def _network_ok(host: str) -> bool:
    try:
        socket.create_connection((host, 443), timeout=4.5).close()
        return True
    except Exception:
        return False


def show(ui_dir: str, tool_id: str) -> dict:
    item = _find_web_tool(ui_dir, tool_id)
    if not item:
        return {"ok": False, "message": "未知工具，或该工具不支持联网打开"}
    url = _safe_url(item.get("url"))
    if not url:
        return {"ok": False, "message": "工具地址不在白名单内"}
    host = urllib.parse.urlsplit(url).hostname or ""
    if not _network_ok(host):
        return {"ok": False, "message": "当前网络不可用，联网工具无法打开"}
    try:
        from launcher import show_site_panel
        r = show_site_panel(url)
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
    r = dict(r or {})
    r["tool"] = item.get("id")
    r["name"] = item.get("name")
    return r


def hide() -> dict:
    try:
        from launcher import hide_site_panel
        return hide_site_panel()
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}


def fullscreen(on: bool) -> dict:
    try:
        from launcher import set_site_fullscreen
        return set_site_fullscreen(bool(on))
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}


def status() -> dict:
    return {"ok": True, "online": True, "allowed": list(ALLOWED_DOMAINS)}
