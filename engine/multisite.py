# -*- coding: utf-8 -*-
"""多平台中心：在程序窗口内容区里嵌入平台官方页面。

不是新开浏览器窗口，也不是 iframe：
  * 启动时预先建一个隐藏 WebView2 窗口，和主窗口共用同一个用户数据目录；
  * 点击平台卡片时，把这个窗口挂到主窗口内容区（顶栏/侧栏保留），加载官方站点；
  * 页面里的登录、扫码、视频、帖子、搜索都由平台官方页面自己完成；
  * 登录态直接复用设置页已经保存的 Cookie，不在多平台中心重复登录。

逐平台启用开关只控制入口显隐与是否允许打开，不清理 Cookie、不退出账号。
"""
from __future__ import annotations

import os

SITES = {
    "bilibili": {
        "key": "bilibili", "name": "B站", "short": "B", "color": "#FB7299",
        "url": "https://www.bilibili.com/",
        "login": "bilibili", "login_name": "B站",
        "desc": "官方首页、热门、搜索和视频；登录态复用设置页的 B站 登录。",
    },
    "tieba": {
        "key": "tieba", "name": "贴吧", "short": "贴", "color": "#3385FF",
        "url": "https://tieba.baidu.com/",
        "login": "baidu", "login_name": "百度（贴吧）",
        "desc": "贴吧官方首页、进吧、帖子和搜索；共用设置页的百度登录。",
    },
    "weibo": {
        "key": "weibo", "name": "微博", "short": "微", "color": "#E6162D",
        "url": "https://weibo.com/",
        "login": "weibo", "login_name": "微博",
        "desc": "微博官方首页、热搜、搜索和发博；登录态复用设置页的微博登录。",
    },
    "zhihu": {
        "key": "zhihu", "name": "知乎", "short": "知", "color": "#1772F6",
        "url": "https://www.zhihu.com/",
        "login": "zhihu", "login_name": "知乎",
        "desc": "知乎官方首页、热榜、问题和回答；登录态复用设置页的知乎登录。",
    },
    "douyin": {
        "key": "douyin", "name": "抖音", "short": "抖", "color": "#161823",
        "url": "https://www.douyin.com/",
        "login": "douyin", "login_name": "抖音",
        "desc": "抖音官方首页、推荐、搜索和视频；登录态复用设置页的抖音登录。",
    },
    "taobao": {
        "key": "taobao", "name": "淘宝", "short": "淘", "color": "#FF5000",
        "url": "https://www.taobao.com/",
        "login": "taobao", "login_name": "淘宝",
        "desc": "官方首页、搜索、商品详情与购物车；登录和支付在官方页完成。",
    },
    "pinduoduo": {
        "key": "pinduoduo", "name": "拼多多", "short": "拼", "color": "#E02E24",
        "url": "https://www.pinduoduo.com/",
        "login": "pinduoduo", "login_name": "拼多多",
        "desc": "官方首页、搜索和商品详情；可能需要扫码登录或使用 App。",
    },
    "xiaohongshu": {
        "key": "xiaohongshu", "name": "小红书", "short": "红", "color": "#FF2442",
        "url": "https://www.xiaohongshu.com/explore",
        "login": "xiaohongshu", "login_name": "小红书",
        "desc": "官方发现页、搜索和笔记；未登录时部分内容受限。",
    },
    "kuaishou": {
        "key": "kuaishou", "name": "快手", "short": "快", "color": "#FF6600",
        "url": "https://www.kuaishou.com/",
        "login": "kuaishou", "login_name": "快手",
        "desc": "官方首页、推荐、搜索和视频；登录多为扫码。",
    },
    "toutiao": {
        "key": "toutiao", "name": "今日头条", "short": "头", "color": "#F04142",
        "url": "https://www.toutiao.com/",
        "login": "toutiao", "login_name": "今日头条",
        "desc": "官方首页、频道、搜索和文章/视频。",
    },
    "netease_music": {
        "key": "netease_music", "name": "网易云音乐", "short": "云", "color": "#C20C0C",
        "url": "https://music.163.com/",
        "login": "netease_music", "login_name": "网易云音乐",
        "desc": "官方首页、搜索、歌单和播放；部分歌曲受版权限制。",
    },
}
ORDER = ("bilibili", "tieba", "weibo", "zhihu", "douyin",
         "taobao", "pinduoduo", "xiaohongshu", "kuaishou", "toutiao",
         "netease_music")
DEFAULT_ENABLED = {k: True for k in ORDER}
LOGIN_KEYS = tuple(dict.fromkeys(SITES[k]["login"] for k in ORDER))


def enabled_map(cfg=None) -> dict:
    """合并默认值后的逐平台启用表；非法值按启用处理，避免误伤老用户。"""
    raw = ((cfg or {}).get("multisite") or {}).get("enabled")
    if not isinstance(raw, dict):
        raw = {}
    return {k: bool(raw.get(k, True)) for k in ORDER}


def is_enabled(cfg, key: str) -> bool:
    return bool(enabled_map(cfg).get(str(key or "").strip().lower(), False))


def login_key(site: str) -> str:
    conf = SITES.get(str(site or "").strip().lower()) or {}
    return str(conf.get("login") or "")


def login_enabled_map(cfg=None) -> dict:
    """把“平台卡片开关”映射到“平台登录行开关”。

    贴吧卡片对应百度登录行；贴吧关闭时百度登录行也隐藏，重新启用即恢复。
    其它平台一一对应。
    """
    sites = enabled_map(cfg)
    out = {k: False for k in LOGIN_KEYS}
    for key in ORDER:
        if sites.get(key):
            out[SITES[key]["login"]] = True
    return out


def sites(cfg=None) -> dict:
    try:
        from launcher import webview_available
        supported = bool(webview_available())
    except Exception:
        supported = os.name == "nt"
    enabled = enabled_map(cfg)
    return {"ok": True, "supported": supported,
            "enabled_count": sum(1 for k in ORDER if enabled[k]),
            "sites": [dict(SITES[k], enabled=enabled[k]) for k in ORDER], "error": ""}


def set_enabled(cfg_manager, site: str, enabled: bool) -> dict:
    """保存单个平台开关；cfg_manager 为 engine.config.ConfigManager。"""
    key = str(site or "").strip().lower()
    if key not in SITES:
        return {"ok": False, "message": "未知平台"}
    cur = enabled_map(cfg_manager.get())
    cur[key] = bool(enabled)
    try:
        cfg_manager.update({"multisite": {"enabled": cur}})
    except Exception as e:
        return {"ok": False, "message": "保存失败：%s: %s" % (type(e).__name__, str(e)[:120])}
    return {"ok": True, "site": key, "enabled": bool(enabled),
            "enabled_count": sum(1 for k in ORDER if cur[k])}


def show(cfg, key: str) -> dict:
    key = str(key or "").strip().lower()
    if key not in SITES:
        return {"ok": False, "code": "unknown", "message": "未知平台"}
    if not is_enabled(cfg, key):
        return {"ok": False, "code": "disabled", "message": "该平台已在设置中关闭"}
    conf = SITES[key]
    try:
        from launcher import show_site_panel
        r = show_site_panel(conf["url"], key=key)
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
    r = dict(r or {})
    r["site"] = key
    r["name"] = conf["name"]
    return r


def hide() -> dict:
    try:
        from launcher import hide_site_panel
        return hide_site_panel()
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}


def fullscreen(on: bool) -> dict:
    """官方应用全屏 / 还原；只改变内嵌页矩形，不产生新的系统窗口。"""
    try:
        from launcher import set_site_fullscreen
        return set_site_fullscreen(bool(on))
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
