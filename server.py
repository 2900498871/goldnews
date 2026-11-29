# -*- coding: utf-8 -*-
"""本地 HTTP API 服务（Windows 桌面端单实例）。

只监听本机回环地址；如确需在局域网内访问，可在启动参数里显式指定 --host。
界面里的所有配置读写都落到本实例的 config.json / secrets.bin / SQLite。
"""
from __future__ import annotations

import hmac
import json
import mimetypes
import os
import re
import secrets
import sys
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import TCPServer


class LocalHTTPServer(ThreadingHTTPServer):
    """跳过 HTTPServer.server_bind 里的 getfqdn 反向解析。

    getfqdn 会触发 idna 编码器；PyInstaller 精简包里一旦缺 encodings.idna，
    启动就会报 LookupError: unknown encoding: idna。这里直接用绑定地址当 server_name。
    """

    daemon_threads = True
    allow_reuse_address = True

    def server_bind(self):
        TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from engine.config import ConfigError, ConfigStore  # noqa: E402
from engine.db import DB  # noqa: E402
from engine.history import PeriodAnalyzer, collect_history_news, resolve_range  # noqa: E402
from engine.monitor import selfcheck  # noqa: E402
from engine.pipeline import Pipeline  # noqa: E402
from engine.renderer import render_history, mail_prefix  # noqa: E402
from engine.scheduler import Scheduler  # noqa: E402
from engine.util import DISCLAIMER, get_logger, iso_bj  # noqa: E402


def _sync_site_platform_state(inst, site: str) -> dict:
    """把当前内嵌官方页的 Cookie 状态同步到平台登录状态。

    设置页平台登录和 multisite 官方页是两个 WebView2 窗口；官方页里的退出
    不会经过平台登录窗口的轮询，所以关闭/切走官方页前补一次同步。
    """
    site = str(site or "").strip().lower()
    if not site:
        return {"ok": False, "message": "缺少平台参数"}
    try:
        from launcher import site_probe
        from engine.multisite import login_key
        from engine.platforms import PLATFORMS, platform_for_url, sync_live_state
        login = login_key(site)
        if not login:
            return {"ok": False, "message": "未知平台"}
        # 带页面登录标记读取：小红书等游客态也会下发 session Cookie，
        # 只按 Cookie 名判断会把游客误判成已登录。
        js = (PLATFORMS.get(login) or {}).get("logged_js") or ""
        probe = site_probe(js)
        if not probe.get("ok") or probe.get("site") != site:
            return {"ok": False, "message": "官方页面未打开或平台不匹配"}
        url = str(probe.get("url") or "")
        if not url.startswith(("http://", "https://")):
            return {"ok": False, "message": "官方页面尚未加载"}
        if str(probe.get("ready_state") or "").lower() == "loading":
            return {"ok": False, "message": "官方页面仍在加载"}
        if platform_for_url(url) != login:
            return {"ok": False, "message": "官方页面域名与平台不匹配"}
        if js and probe.get("logged_marker") is None:
            return {"ok": False, "message": "页面登录标记读取失败"}
        logged = probe.get("logged_marker") if js else None
        return sync_live_state(inst.data_dir, login, probe.get("cookie_names") or [],
                               logged=logged)
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, str(e)[:120])}


def _api_token(data_dir: str, enabled: bool) -> str:
    """非回环绑定才启用 API 令牌；令牌落盘但不进日志。"""
    if not enabled:
        return ""
    path = os.path.join(data_dir, "api_token.txt")
    try:
        if os.path.isfile(path):
            with open(path, "r", encoding="utf-8") as f:
                tok = f.read().strip()
            if tok:
                return tok
        tok = secrets.token_urlsafe(24)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(tok)
        return tok
    except OSError:
        return secrets.token_urlsafe(24)


def _loopback(host: str) -> bool:
    return str(host or "").strip().lower() in ("127.0.0.1", "localhost", "::1")


class Instance:
    def __init__(self, root: str, port: int, host: str = "127.0.0.1",
                 dir_name: str = "desktop", data_dir: str | None = None,
                 ui_dir: str | None = None):
        # 仅保留 Windows 桌面端：app_kind 固定为 desktop
        # dir_name 是构建目录；data_dir / ui_dir 允许显式覆盖（测试实例、冻结 exe 用）
        self.app_kind = "desktop"
        self.dir_name = dir_name
        self.root = os.path.abspath(root)
        self.port = port
        self.host = host
        self.data_dir = os.path.abspath(data_dir or os.path.join(self.root, self.dir_name, "data"))
        self.ui_dir = os.path.abspath(ui_dir or os.path.join(self.root, self.dir_name, "ui"))
        os.makedirs(self.data_dir, exist_ok=True)
        self.api_token = _api_token(self.data_dir, not _loopback(host))
        try:
            from engine.export import apply_pending_restore
            restored = apply_pending_restore(self.data_dir)
            if restored:
                print("已应用暂存的备份恢复，原数据保留在 %s" % restored.get("pre_restore"))
        except Exception as e:
            print("应用暂存恢复失败：%s: %s" % (type(e).__name__, e))
        self.log = get_logger("golddesk-" + self.app_kind,
                              os.path.join(self.data_dir, "app.log"))
        self.cfg = ConfigStore(self.data_dir)
        self.db = DB(os.path.join(self.data_dir, "golddesk.db"), self.cfg.instance_id)
        self.pipeline = Pipeline(self.cfg, self.db, self.log)
        from engine.sync import SyncService
        self.sync = SyncService(self.cfg, self.db, self.log, port, self.data_dir, inst=self)
        self.sync.mailer = self.pipeline.mailer
        self.pipeline.mailer.sync = self.sync
        self.history = PeriodAnalyzer(self.cfg, self.db, self.log)
        self.history_lock = threading.Lock()
        self._last_history_ts = 0.0
        self.merge_lock = threading.Lock()
        self.merge_state = {"running": False, "phase": "", "message": "", "percent": 0,
                            "detail": "", "started_at": "", "finished_at": "", "error": ""}
        from engine.daily import DailyService
        # 「每日资讯」的素材就是「资讯与 AI 研判」页的内容：生成前先跑一次该页的新闻采集
        self.daily = DailyService(
            self.cfg, self.db, self.pipeline.ai, self.pipeline.mailer, self.log,
            collect_brief=lambda trigger: self.pipeline.run(kind="news", trigger=trigger, send_mail=False),
            collect_stock=lambda trigger: self.pipeline.stock_news.collect(trigger))
        self.scheduler = Scheduler(self.cfg, self.db, self.pipeline, self.log, daily=self.daily)
        self.scheduler.start()
        self.log.info("实例启动 | kind=%s | id=%s | port=%s", self.app_kind, self.cfg.instance_id, port)

    def state(self):
        s = self.pipeline.state()
        s["next_push"] = self.scheduler.next_push or self.scheduler._next_push(self.cfg.get())
        s["scheduler_running"] = bool(self.scheduler.thread and self.scheduler.thread.is_alive())
        s["disclaimer"] = DISCLAIMER
        s["port"] = self.port
        s["stock_news"] = self.db.recent_stock_news(24, 8)
        # 国内金价卡要展示买/卖价与日内高低：这些只在源原始报文里，取出后挂到 extra
        for p in s.get("prices") or []:
            if p.get("symbol") == "Au99.99" and p.get("raw_json"):
                try:
                    p["extra"] = json.loads(p["raw_json"]).get("extra") or {}
                except Exception:
                    p["extra"] = {}
        return s


def _json(handler, data, code=200):
    body = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def make_handler(inst: Instance):
    class Handler(BaseHTTPRequestHandler):
        server_version = "DailyAssistant/1.0"

        def log_message(self, fmt, *args):
            # 不把带 query 的 URL 打进日志，避免任何敏感串落盘
            pass

        def _static(self, rel: str):
            path = os.path.normpath(os.path.join(inst.ui_dir, rel))
            if not path.startswith(inst.ui_dir) or not os.path.isfile(path):
                self.send_error(404)
                return
            ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            with open(path, "rb") as f:
                body = f.read()
            if rel == "index.html" and inst.api_token and self.client_address[0] in (
                    "127.0.0.1", "::1", "::ffff:127.0.0.1"):
                body = body.replace(b'"__GD_TOKEN__"',
                                    b'"' + inst.api_token.encode("utf-8") + b'"')
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _body(self) -> dict:
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if not n:
                    return {}
                return json.loads(self.rfile.read(n).decode("utf-8"))
            except Exception:
                return {}

        def _token_ok(self, q: dict | None = None, body: dict | None = None) -> bool:
            if not inst.api_token:
                return True
            supplied = (self.headers.get("X-GoldDesk-Token") or "").strip()
            if not supplied and q:
                supplied = (q.get("token") or [""])[0]
            if not supplied and body:
                supplied = str(body.get("token") or "")
            return bool(supplied) and hmac.compare_digest(supplied, inst.api_token)

        def _deny_token(self):
            _json(self, {"ok": False, "message": "需要访问令牌：请在启动日志给出的带 token 链接打开"}, 401)

        def do_GET(self):
            u = urllib.parse.urlsplit(self.path)
            p, q = u.path, urllib.parse.parse_qs(u.query)
            if p.startswith("/api/") and p != "/api/health" and not self._token_ok(q=q):
                return self._deny_token()
            try:
                if p in ("/", "/index.html"):
                    return self._static("index.html")
                if p.startswith("/ui/"):
                    return self._static(p[4:])
                if p == "/api/state":
                    return _json(self, inst.state())
                if p == "/api/stocks/overview":
                    from engine.stocks import overview as stocks_overview
                    force = str((q.get("force") or ["0"])[0]).lower() in ("1", "true", "yes")
                    return _json(self, stocks_overview(inst.data_dir, force=force))
                if p == "/api/stocks/chart":
                    from engine.stocks import chart as stocks_chart
                    period = str((q.get("period") or ["6m"])[0]).lower()
                    force = str((q.get("force") or ["0"])[0]).lower() in ("1", "true", "yes")
                    return _json(self, stocks_chart(inst.data_dir, period=period, force=force))
                if p == "/api/stocks/insight":
                    from engine.stocks import (overview as stocks_overview,
                                               chart as stocks_chart,
                                               insight as stocks_insight)
                    force = str((q.get("force") or ["0"])[0]).lower() in ("1", "true", "yes")
                    ov = stocks_overview(inst.data_dir)
                    ch = stocks_chart(inst.data_dir, period="6m")
                    news = inst.db.recent_stock_news(24, 8)
                    return _json(self, stocks_insight(inst.data_dir, ov, ch, news,
                                                       ai=inst.pipeline.ai, force=force))
                if p == "/api/stocks/news":
                    from engine.stocks import overview as stocks_overview
                    force = str((q.get("force") or ["0"])[0]).lower() in ("1", "true", "yes")
                    if force:
                        r = inst.pipeline.stock_news.collect("manual")
                    else:
                        r = {"news": inst.db.recent_stock_news(24, 8), "stored": 0}
                    return _json(self, {"ok": True, "news": r.get("news", []),
                                        "stored": r.get("stored", 0), "note": r.get("note", ""),
                                        "overview": stocks_overview(inst.data_dir)})
                if p == "/api/gold_history":
                    from engine.goldhist import gold_history
                    return _json(self, gold_history((q.get("symbol") or ["domestic"])[0],
                                                    (q.get("period") or ["6m"])[0]))
                if p == "/api/config":
                    d = inst.cfg.public()
                    from engine.autostart import status as _as_status
                    d["autostart_status"] = _as_status()
                    return _json(self, d)
                if p == "/api/sync/status":
                    return _json(self, inst.sync.public_status())
                if p == "/api/sync/discovered":
                    return _json(self, {"ok": True,
                                        "discovered": inst.sync.public_status().get("discovered", [])})
                if p == "/api/daily":
                    return _json(self, self._daily_get((q.get("kind") or ["news"])[0], q))
                if p == "/api/daily/progress":
                    return _json(self, inst.daily.progress_state())
                if p == "/api/scheduler/status":
                    return _json(self, inst.scheduler.snapshot())
                if p == "/api/export/backups":
                    from engine.export import list_backups
                    return _json(self, list_backups(inst))
                if p == "/api/export/merge/status":
                    from engine.merge import merge_status
                    return _json(self, merge_status(inst))
                if p == "/api/daily/docs":
                    return _json(self, self._daily_docs(q))
                if p == "/api/daily/article":
                    # 列表点标题：读本机正文；没存过就按需现抓一次
                    return _json(self, inst.daily.article_detail(
                        (q.get("key") or [""])[0], (q.get("url") or [""])[0],
                        (q.get("title") or [""])[0]))
                if p == "/api/platforms/status":
                    from engine.platforms import status as platform_status
                    return _json(self, platform_status(inst.data_dir, inst.cfg.get()))
                if p == "/api/multisite/sites":
                    from engine.multisite import sites as multisite_sites
                    return _json(self, multisite_sites(inst.cfg.get()))
                if p == "/api/tools/catalog":
                    from engine.tools import catalog as tools_catalog
                    return _json(self, {"ok": True, "catalog": tools_catalog(inst.ui_dir)})
                if p == "/api/selfcheck":
                    return _json(self, selfcheck(inst.cfg, inst.db, inst.pipeline))
                if p == "/api/report":
                    rid = int((q.get("id") or [0])[0])
                    r = inst.db.report(rid)
                    return _json(self, r or {"error": "报告不存在"})
                if p == "/api/history/runs":
                    return _json(self, {"ok": True, "runs": inst.db.recent_history_runs(12)})
                if p == "/api/health":
                    return _json(self, {"ok": True, "app_kind": inst.app_kind,
                                        "instance_id": inst.cfg.instance_id, "time": iso_bj()})
                if p == "/api/system/health":
                    import shutil
                    from engine.export import list_backups
                    du = shutil.disk_usage(inst.data_dir)
                    db_check = "unknown"
                    try:
                        with inst.db.conn() as c:
                            db_check = str(c.execute("PRAGMA quick_check").fetchone()[0])
                    except Exception as e:
                        db_check = "%s: %s" % (type(e).__name__, str(e)[:120])
                    backups = list_backups(inst).get("backups", [])
                    return _json(self, {
                        "ok": True,
                        "disk_free_gb": round(du.free / (1024.0 ** 3), 1),
                        "disk_total_gb": round(du.total / (1024.0 ** 3), 1),
                        "db_check": db_check,
                        "latest_backup": backups[0] if backups else None,
                        "checked_at": iso_bj()
                    })
                self.send_error(404)
            except Exception as e:
                _json(self, {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}, 500)

        def do_POST(self):
            u = urllib.parse.urlsplit(self.path)
            p = u.path
            body = self._body()
            if p.startswith("/api/") and not self._token_ok(q=urllib.parse.parse_qs(u.query), body=body):
                return self._deny_token()
            try:
                # 仅允许本机调用：给无控制台的 exe 提供干净退出入口；平台登录和多平台内容只在本机
                if p in ("/api/shutdown", "/api/window") or p.startswith("/api/platforms/") or p.startswith("/api/multisite/") or p.startswith("/api/tools/") or p.startswith("/api/sync/"):
                    if self.client_address[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
                        return _json(self, {"ok": False, "message": "仅允许本机操作"}, 403)
                    origin = self.headers.get("Origin") or ""
                    if origin and not (origin.startswith("http://127.0.0.1:") or
                                       origin.startswith("http://localhost:")):
                        return _json(self, {"ok": False, "message": "来源不被允许"}, 403)
                if p.startswith("/api/sync/"):
                    if p == "/api/sync/settings":
                        auto = bool(body.get("auto_sync"))
                        dedupe = bool(body.get("mail_dedupe"))
                        return _json(self, inst.sync.set_self_settings(auto, dedupe))
                    if p == "/api/sync/pair/start":
                        return _json(self, inst.sync.start_pair_code())
                    if p == "/api/sync/pair":
                        return _json(self, inst.sync.pair_with(
                            str(body.get("host") or ""), body.get("port") or 45871,
                            str(body.get("code") or "")))
                    if p == "/api/sync/remove":
                        return _json(self, inst.sync.remove_peer(str(body.get("id") or "")))
                    if p == "/api/sync/now":
                        return _json(self, inst.sync.sync_now())
                    if p == "/api/sync/full":
                        return _json(self, inst.sync.start_full_sync(str(body.get("peer_id") or "")))
                    if p == "/api/sync/platforms":
                        return _json(self, inst.sync.push_platforms(
                            str(body.get("peer_id") or ""), body.get("platforms") or []))
                    if p == "/api/sync/discover":
                        inst.sync._broadcast()
                        return _json(self, {"ok": True,
                                            "discovered": inst.sync.public_status().get("discovered", [])})
                    return _json(self, {"ok": False, "message": "未知同步操作"}, 404)
                if p.startswith("/api/platforms/"):
                    from engine.platforms import (logout_local, clear_local,
                                                  start_password_login, start_sms_login,
                                                  submit_login_code, start_qr_login,
                                                  start_login, cancel_login)
                    platform = str(body.get("platform") or "").strip()
                    if not platform:
                        return _json(self, {"ok": False, "message": "缺少平台参数"}, 400)
                    # 登录入口与多平台卡片共用逐平台开关；退出/清除仍允许调用
                    if p in ("/api/platforms/login_password", "/api/platforms/login_sms",
                             "/api/platforms/login_code", "/api/platforms/login_qr",
                             "/api/platforms/login_official"):
                        from engine.multisite import login_enabled_map
                        enabled = login_enabled_map(inst.cfg.get())
                        if platform in enabled and not enabled.get(platform):
                            return _json(self, {"ok": False, "code": "disabled",
                                                "message": "该平台已在设置中关闭"})
                    if p == "/api/platforms/login_password":
                        r = start_password_login(inst.data_dir, platform,
                                                 str(body.get("username") or ""),
                                                 str(body.get("password") or ""))
                    elif p == "/api/platforms/login_sms":
                        r = start_sms_login(inst.data_dir, platform, str(body.get("phone") or ""))
                    elif p == "/api/platforms/login_code":
                        r = submit_login_code(inst.data_dir, platform, str(body.get("code") or ""))
                    elif p == "/api/platforms/login_qr":
                        r = start_qr_login(inst.data_dir, platform)
                    elif p == "/api/platforms/login_official":
                        r = start_login(inst.data_dir, platform)
                    elif p == "/api/platforms/cancel":
                        r = cancel_login(inst.data_dir, platform)
                    elif p == "/api/platforms/logout":
                        r = logout_local(inst.data_dir, platform)
                        if r.get("ok") and not r.get("active"):
                            try:
                                from launcher import site_current_key, hide_site_panel
                                from engine.multisite import login_key
                                cur = site_current_key()
                                if cur and login_key(cur) == platform:
                                    r["closed_open_site"] = bool(hide_site_panel().get("ok"))
                            except Exception:
                                pass
                    elif p == "/api/platforms/clear":
                        r = clear_local(inst.data_dir, platform)
                    else:
                        return _json(self, {"ok": False, "message": "未知平台操作"}, 404)
                    return _json(self, r)
                if p == "/api/multisite/enabled":
                    from engine.multisite import set_enabled as multisite_set_enabled, login_key
                    site = str(body.get("site") or "").strip().lower()
                    if not site:
                        return _json(self, {"ok": False, "message": "缺少平台参数"}, 400)
                    want = bool(body.get("enabled"))
                    r = multisite_set_enabled(inst.cfg, site, want)
                    if r.get("ok") and not want:
                        cancelled = False
                        try:
                            from engine.platforms import cancel_login
                            cancelled = bool(cancel_login(inst.data_dir, login_key(site)).get("cancelled"))
                        except Exception:
                            cancelled = False
                        closed = False
                        try:
                            from launcher import site_current_key, hide_site_panel
                            if site_current_key() == site:
                                _sync_site_platform_state(inst, site)
                                closed = bool(hide_site_panel().get("ok"))
                        except Exception:
                            closed = False
                        r["cancelled_login"] = cancelled
                        r["closed_open_site"] = closed
                    return _json(self, r)
                if p == "/api/multisite/show":
                    from engine.multisite import show as multisite_show
                    from launcher import site_current_key
                    site = str(body.get("site") or "").strip().lower()
                    if not site:
                        return _json(self, {"ok": False, "message": "缺少平台参数"}, 400)
                    current = site_current_key()
                    if current and current != site:
                        _sync_site_platform_state(inst, current)
                    return _json(self, multisite_show(inst.cfg.get(), site))
                if p == "/api/multisite/hide":
                    from engine.multisite import hide as multisite_hide
                    from launcher import site_current_key
                    current = site_current_key()
                    if current:
                        _sync_site_platform_state(inst, current)
                    return _json(self, multisite_hide())
                if p == "/api/multisite/fullscreen":
                    from engine.multisite import fullscreen as multisite_fullscreen
                    return _json(self, multisite_fullscreen(bool(body.get("on"))))
                if p == "/api/tools/catalog":
                    from engine.tools import catalog as tools_catalog
                    return _json(self, {"ok": True, "catalog": tools_catalog(inst.ui_dir)})
                if p == "/api/tools/open":
                    from engine.tools import show as tools_show
                    return _json(self, tools_show(inst.ui_dir, str(body.get("id") or "")))
                if p == "/api/tools/hide":
                    from engine.tools import hide as tools_hide
                    return _json(self, tools_hide())
                if p == "/api/tools/fullscreen":
                    from engine.tools import fullscreen as tools_fullscreen
                    return _json(self, tools_fullscreen(bool(body.get("on"))))
                if p == "/api/window":
                    if os.name != "nt":
                        return _json(self, {"ok": False, "message": "仅 Windows 桌面端支持窗口控制"})
                    try:
                        from launcher import window_action, notify
                        act = str(body.get("action") or "info")
                        if act == "notify":
                            r = {"ok": notify(str(body.get("title") or "日常小助手"),
                                              str(body.get("text") or ""))}
                        else:
                            r = window_action(act, float(body.get("dx") or 0),
                                              float(body.get("dy") or 0),
                                              float(body.get("cap") or 0),
                                              float(body.get("dpr") or 0))
                        if act == "quit" and r.get("ok"):
                            try:
                                from engine.platforms import close_all
                                close_all()
                            except Exception:
                                pass
                            threading.Timer(0.8, self.server.shutdown).start()
                            inst.log.info("收到退出指令，窗口与后台服务同步停止")
                    except Exception as e:
                        r = {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
                    return _json(self, r)
                if p == "/api/shutdown":
                    srv = self.server
                    threading.Timer(0.4, srv.shutdown).start()
                    inst.log.info("收到本机退出请求，调度器与 HTTP 服务即将停止")
                    return _json(self, {"ok": True, "message": "本端服务正在退出"})
                if p == "/api/config":
                    r = inst.cfg.update(body.get("config") or {})
                    inst.db.config_log(r["config_version"], body.get("summary") or "配置保存")
                    inst.db.audit("config_save", "v%s 本端配置保存" % r["config_version"])
                    r["message"] = "本端配置已保存，调度器将即时重载"
                    return _json(self, r)
                if p == "/api/config/rollback":
                    r = inst.cfg.rollback()
                    inst.db.audit("config_rollback", "回滚到上一版本")
                    return _json(self, r)
                if p == "/api/test/smtp":
                    return _json(self, inst.pipeline.mailer.test_connection(body.get("override")))
                if p == "/api/test/deepseek":
                    return _json(self, inst.pipeline.ai.test_connection())
                if p == "/api/test/mail":
                    return _json(self, inst.pipeline.mailer.send_test_mail(body.get("override")))
                if p == "/api/selfcheck":
                    return _json(self, selfcheck(inst.cfg, inst.db, inst.pipeline))
                if p == "/api/fetch":
                    action = body.get("action") or "fetch_and_analyze"
                    mapping = {
                        "refresh_prices": dict(kind="prices", send_mail=False),
                        "fetch_news": dict(kind="news", send_mail=False),
                        "re_analyze": dict(kind="analyze", send_mail=False),
                        "fetch_and_analyze": dict(kind="full", send_mail=bool(body.get("send_mail"))),
                        "flash": dict(kind="flash", send_mail=bool(body.get("send_mail"))),
                        "daily": dict(kind="daily_summary", send_mail=bool(body.get("send_mail"))),
                    }
                    if action not in mapping:
                        return _json(self, {"ok": False, "message": "未知动作"}, 400)
                    kw = dict(mapping[action])
                    kw.update(trigger="manual", force=bool(body.get("force")))
                    return _json(self, inst.pipeline.run(**kw))
                if p == "/api/push-now":
                    kind = body.get("kind") if body.get("kind") in ("flash", "daily_summary") else "flash"
                    return _json(self, inst.pipeline.run(kind=kind, trigger="manual",
                                                         send_mail=bool(body.get("send_mail")), force=True))
                if p == "/api/schedule":
                    return _json(self, self._schedule_op(body))
                if p == "/api/scheduler/retry":
                    key = str(body.get("key") or "").strip()
                    if not key or len(key) > 120:
                        return _json(self, {"ok": False, "message": "缺少时点 key"}, 400)
                    inst.db.clear_slot_fired(key)
                    inst.scheduler._daily_fails.pop(key, None)
                    return _json(self, {"ok": True, "message": "已清除该时点，下一轮调度会重新尝试"})
                if p == "/api/autostart":
                    from engine.autostart import set_enabled as _as_set
                    r = _as_set(bool(body.get("enabled")))
                    if r.get("ok"):
                        inst.db.audit("autostart", "开机自启动 → %s" % ("开启" if r.get("enabled") else "关闭"))
                    return _json(self, r)
                if p == "/api/stocks/fetch":
                    from engine.stocks import (overview as stocks_overview,
                                               chart as stocks_chart,
                                               insight as stocks_insight)
                    action = str(body.get("action") or "all")
                    if action not in ("refresh", "news", "insight", "all", "daily"):
                        return _json(self, {"ok": False, "message": "未知动作"}, 400)
                    result = {"ok": True, "action": action}
                    if action in ("news", "all", "daily"):
                        coll = inst.pipeline.stock_news.collect("manual")
                        result["stock_news"] = {"stored": coll.get("stored", 0),
                                                "total": coll.get("total", 0),
                                                "note": coll.get("note", "")}
                    ov = stocks_overview(inst.data_dir, force=action in ("refresh", "all"))
                    ch = stocks_chart(inst.data_dir, period="6m", force=action in ("refresh", "all"))
                    if action in ("insight", "all", "daily"):
                        news = inst.db.recent_stock_news(24, 8)
                        result["insight"] = stocks_insight(inst.data_dir, ov, ch, news,
                                                           ai=inst.pipeline.ai, force=True)
                    result["overview"] = ov
                    if action == "daily":
                        r = inst.daily.run_day("stock", trigger="manual", force=True,
                                               send_mail=bool(body.get("send_mail")))
                        result["daily"] = {"ok": r.get("ok"), "items": r.get("items"),
                                           "path": r.get("path")}
                    return _json(self, result)
                if p == "/api/daily/run":
                    kind = body.get("kind") if body.get("kind") in ("news", "brief", "stock", "mil") else "news"
                    sm = body.get("send_mail")
                    return _json(self, inst.daily.run_day(kind, trigger="manual", force=bool(body.get("force")),
                                                          send_mail=None if sm is None else bool(sm)))
                if p == "/api/daily/run_all":
                    sm = body.get("send_mail")
                    return _json(self, inst.daily.run_all_day(
                        trigger="manual", force=bool(body.get("force")),
                        send_mail=None if sm is None else bool(sm)))
                if p == "/api/daily/digest_all":
                    sm = body.get("send_mail")
                    return _json(self, inst.daily.run_all_digest(
                        trigger="manual", force=bool(body.get("force")),
                        send_mail=None if sm is None else bool(sm),
                        period=body.get("period")))
                if p == "/api/daily/digest":
                    kind = body.get("kind") if body.get("kind") in ("news", "brief", "stock", "mil") else "news"
                    sm = body.get("send_mail")
                    return _json(self, inst.daily.run_digest(kind, trigger="manual", force=bool(body.get("force")),
                                                             send_mail=None if sm is None else bool(sm),
                                                             period=body.get("period")))
                if p == "/api/daily/preview":
                    mode = str(body.get("mode") or "day")
                    if mode not in ("day", "digest", "flash"):
                        mode = "day"
                    return _json(self, inst.daily.mail_preview(
                        mode=mode, period=body.get("period")))
                if p == "/api/export/daily":
                    from engine.export import export_daily_range
                    return _json(self, export_daily_range(
                        inst, body.get("kind") or "news",
                        body.get("start") or "", body.get("end") or ""))
                if p == "/api/export/backups":
                    from engine.export import list_backups
                    return _json(self, list_backups(inst))
                if p == "/api/export/merge/preview":
                    from engine.merge import preview_backup
                    return _json(self, preview_backup(inst, body.get("name") or "",
                                                      body.get("sections")))
                if p == "/api/export/merge":
                    from engine.merge import merge_backup
                    return _json(self, merge_backup(inst, body.get("name") or "",
                                                body.get("sections")))
                if p == "/api/export/restore":
                    from engine.export import stage_restore
                    return _json(self, stage_restore(
                        inst, body.get("name") or "", body.get("password") or ""))
                if p == "/api/diagnostics":
                    from engine.diagnostics import diagnostics_zip
                    return _json(self, diagnostics_zip(inst))
                if p == "/api/export/doc":
                    from engine.export import export_doc
                    return _json(self, export_doc(inst, body.get("path") or "",
                                                  body.get("format") or "doc"))
                if p == "/api/export/trades":
                    from engine.export import export_trades_csv
                    return _json(self, export_trades_csv(inst))
                if p == "/api/export/backup":
                    from engine.export import backup_zip
                    return _json(self, backup_zip(
                        inst, bool(body.get("include_secrets")), body.get("password") or ""))
                if p == "/api/export/open":
                    from engine.export import open_path
                    return _json(self, open_path(inst, body.get("path") or ""))
                if p == "/api/daily/open":
                    kind = body.get("kind") if body.get("kind") in ("news", "brief", "stock", "mil") else "news"
                    folder = inst.daily.doc_dir(kind)
                    if os.name != "nt":
                        return _json(self, {"ok": False, "message": "仅 Windows 支持打开文件夹"})
                    os.startfile(folder)  # noqa: S606 - 打开的是本端自己的文档目录
                    return _json(self, {"ok": True, "path": folder})
                if p == "/api/daily/article/open":
                    kind = body.get("kind") if body.get("kind") in ("news", "brief", "stock", "mil") else "news"
                    day = str(body.get("day") or iso_bj()[:10])
                    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                        return _json(self, {"ok": False, "message": "日期格式不对"})
                    path = inst.daily.article_path(kind, day)
                    if not os.path.isfile(path):
                        return _json(self, {"ok": False, "message": "当天还没有正文文件，先生成一次即可"})
                    if os.name != "nt":
                        return _json(self, {"ok": False, "message": "仅 Windows 支持直接打开文件"})
                    os.startfile(path)  # noqa: S606 - 打开的是本端自己抓下来的正文文件
                    return _json(self, {"ok": True, "path": path})
                if p == "/api/master":
                    cfg = inst.cfg.get()
                    cfg["push_master_switch"] = bool(body.get("enabled"))
                    r = inst.cfg.update({"push_master_switch": cfg["push_master_switch"]})
                    inst.db.audit("master_switch", "本端定时推送总开关 → %s" % cfg["push_master_switch"])
                    return _json(self, r)
                if p == "/api/holdings":
                    try:
                        g = float(body.get("grams") or 0)
                        c = float(body.get("cost_per_gram") or 0)
                    except ValueError:
                        return _json(self, {"ok": False, "message": "克数与成本必须为数字"}, 400)
                    if g < 0 or c < 0:
                        return _json(self, {"ok": False, "message": "不能为负数"}, 400)
                    inst.db.save_holdings(g, c, str(body.get("note") or "")[:120])
                    inst.db.audit("holdings", "手工录入持仓 %s 克 / 成本 %s 元每克" % (g, c))
                    return _json(self, {"ok": True, "message": "持仓已保存到本端（手工录入，未连接银行）"})
                if p == "/api/trade":
                    # 仅本端流程演示与审计留痕；未接银行官方接口，绝不发起真实交易
                    if inst.cfg.get().get("trade", {}).get("kill_switch", True):
                        return _json(self, {"ok": False,
                                            "message": "交易熔断已开启；且当前未接入银行官方开放接口，不会发起任何真实交易"})
                    inst.db.audit("trade_simulated", "本端二次确认流程演示（无真实下单）")
                    return _json(self, {"ok": True, "simulated": True,
                                        "message": "已完成本端二次确认与审计留痕；未连接银行接口，无真实交易"})
                if p == "/api/backtest":
                    return _json(self, self._backtest(body))
                if p == "/api/history/analyze":
                    return _json(self, self._history_analyze(body))
                self.send_error(404)
            except ConfigError as e:
                _json(self, {"ok": False, "message": str(e)}, 400)
            except ValueError as e:
                _json(self, {"ok": False, "message": str(e)}, 400)
            except Exception as e:
                inst.log.error("API %s 失败: %s\n%s", p, e, traceback.format_exc()[:600])
                _json(self, {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}, 500)

        def _daily_get(self, kind: str, q: dict) -> dict:
            """/api/daily?kind=news|brief|stock|mil[&path=...]：状态；带 path 时读取一份文档正文。"""
            if kind not in ("news", "brief", "stock", "mil"):
                kind = "news"
            if q.get("path"):
                return inst.daily.read_doc(kind, (q.get("path") or [""])[0])
            return inst.daily.state(kind)

        def _daily_docs(self, q: dict) -> dict:
            """每日文档/汇总查询：按月份或日期区间、关键词（摘要/标题/正文）过滤。"""
            kind = (q.get("kind") or ["news"])[0]
            if kind not in ("news", "brief", "stock", "mil"):
                kind = "news"
            month = (q.get("month") or [""])[0].strip()
            start = (q.get("start") or [""])[0].strip()
            end = (q.get("end") or [""])[0].strip()
            if month:
                start = start or month + "-01"
                end = end or month + "-31"
            text = (q.get("q") or [""])[0].strip()
            where, args = "kind=?", [kind]
            if start:
                where += " AND day>=?"
                args.append(start)
            if end:
                where += " AND day<=?"
                args.append(end)
            rows = inst.db.rows(
                "SELECT day,path,ai_available,summary_md,counts_json,generated_at FROM daily_doc "
                "WHERE %s ORDER BY day DESC LIMIT 400" % where, tuple(args))
            title_days = set()
            if text:
                if kind == "stock":
                    trows = inst.db.rows(
                        "SELECT DISTINCT COALESCE(NULLIF(substr(published_at_bj,1,10),''), "
                        "substr(fetched_at,1,10)) AS day FROM stock_news_item "
                        "WHERE COALESCE(NULLIF(substr(published_at_bj,1,10),''), substr(fetched_at,1,10)) "
                        "BETWEEN ? AND ? AND (title LIKE ? OR summary LIKE ?) LIMIT 400",
                        (start or "0000-00-00", end or "9999-99-99", "%" + text + "%", "%" + text + "%"))
                else:
                    trows = inst.db.rows(
                        "SELECT DISTINCT day FROM daily_item WHERE kind=? AND day>=? AND day<=? "
                        "AND (title LIKE ? OR summary LIKE ?) LIMIT 400",
                        (kind, start or "0000-00-00", end or "9999-99-99",
                         "%" + text + "%", "%" + text + "%"))
                title_days = {r["day"] for r in trows}
            root = os.path.abspath(inst.daily.doc_root())
            out = []
            for r in rows:
                d = dict(r)
                summary = d.pop("summary_md", "") or ""
                raw = re.sub(r"[#>*`\-]+", "", summary)
                hit = (not text) or (text in summary) or (text in d["day"]) or (d["day"] in title_days)
                snippet = raw[:120].strip()
                if text and not hit and len(text) >= 2:
                    path = os.path.abspath(d.get("path") or "")
                    if path.startswith(root + os.sep) and os.path.isfile(path) and os.path.getsize(path) <= 12 * 1024 * 1024:
                        try:
                            with open(path, "r", encoding="utf-8", errors="replace") as f:
                                content = f.read()
                            pos = content.find(text)
                            if pos >= 0:
                                hit = True
                                snippet = re.sub(r"[#>*`\-]+", "", content[max(0, pos - 40):pos + 100]).strip()
                        except OSError:
                            pass
                if not hit:
                    continue
                d["snippet"] = snippet or "标题匹配"
                out.append(d)
            dg = inst.db.recent_digests(kind, 60)
            return {"ok": True, "kind": kind, "month": month, "q": text,
                    "start": start, "end": end, "docs": out, "digests": [dict(x) for x in dg]}

        def _schedule_op(self, body: dict) -> dict:
            cfg = inst.cfg.get()
            sch = cfg.setdefault("push_schedule", {})
            slots = sch.setdefault("slots", [])
            op = body.get("op")
            if op == "add":
                import uuid
                t = body.get("time") or "07:15"
                if not re.fullmatch(r"\d{2}:\d{2}", t):
                    return {"ok": False, "message": "时间格式必须为 HH:mm"}
                slots.append({"id": "s" + uuid.uuid4().hex[:8], "time": t,
                              "type": body.get("type") or "flash", "enabled": True,
                              "channels": body.get("channels") or ["mail"],
                              "note": body.get("note") or ""})
            elif op == "del":
                slots[:] = [s for s in slots if s.get("id") != body.get("id")]
            elif op == "update":
                for s in slots:
                    if s.get("id") == body.get("id"):
                        for k in ("time", "type", "enabled", "channels", "note"):
                            if k in body:
                                s[k] = body[k]
            elif op == "toggle":
                for s in slots:
                    if s.get("id") == body.get("id"):
                        s["enabled"] = not s.get("enabled", True)
            elif op == "clear":
                slots[:] = []
            elif op == "settings":
                for k in ("quiet_hours", "max_event_mails_per_day", "skip_on_market_closed", "daily_summary_slot"):
                    if k in body:
                        sch[k] = body[k]
            else:
                return {"ok": False, "message": "未知操作时点"}
            r = inst.cfg.update({"push_schedule": sch})
            inst.db.audit("schedule", "时点表 %s，本端 v%s" % (op, r["config_version"]))
            r["message"] = "本端时点表已更新并热重载"
            return r

        def _history_analyze(self, body: dict) -> dict:
            """FR-16：按时段采集新闻 → AI 情景研判 → 生成报告 → 可选发信。"""
            cfg = inst.cfg.get()
            hcfg = cfg.get("history_analysis", {})
            rng = resolve_range(body.get("preset") or hcfg.get("default_preset", "6m"),
                                body.get("start"), body.get("end"))
            gap = float(hcfg.get("min_interval_seconds", 20))
            with inst.history_lock:
                if not body.get("force") and time.time() - inst._last_history_ts < gap:
                    return {"ok": False, "throttled": True,
                            "message": "时段研判执行过于频繁，请在 %.0f 秒后重试" %
                                       (gap - (time.time() - inst._last_history_ts))}
                inst._last_history_ts = time.time()
                max_items = max(10, min(200, int(body.get("max_items") or hcfg.get("max_items", 60))))
                horizon = str(body.get("horizon") or hcfg.get("forward_horizon", "1-3m"))
                col = collect_history_news(cfg, inst.db, inst.log, rng,
                                           inst.cfg.secret, max_items)
                ana = inst.history.analyze(rng, col, horizon, force=bool(body.get("force")))
                report = render_history(rng, col, ana.get("result") or {}, ana, prefix=mail_prefix(cfg))
                report["signal_id"] = None
                report["id"] = inst.db.insert_report(report)
                delivery = None
                if body.get("send_mail"):
                    delivery = inst.pipeline.mailer.send_report(report)
                run_id = inst.db.insert_history_run({
                    "start_date": rng["start"], "end_date": rng["end"], "preset": rng["preset"],
                    "news_count": col["total"], "topic_stats": col["topic_stats"],
                    "source_status": col["sources"], "result": ana.get("result") or {},
                    "report_id": report["id"],
                    "delivered": bool(delivery and delivery.get("ok")),
                })
                inst.db.audit("history_analysis",
                              "时段研判 %s~%s 样本 %d 条，报告 #%s，邮件 %s" %
                              (rng["start"], rng["end"], col["total"], report["id"],
                               "已发送" if delivery and delivery.get("ok") else "未发送"))
                return {"ok": True, "range": rng, "collection": col,
                        "analysis": {"available": ana.get("available"),
                                     "reason": ana.get("reason"),
                                     "result": ana.get("result"),
                                     "warnings": ana.get("warnings", []),
                                     "usage": ana.get("usage")},
                        "report": {"id": report["id"], "subject": report["subject"]},
                        "delivery": delivery, "run_id": run_id,
                        "finished_at": iso_bj(), "disclaimer": DISCLAIMER}

        def _backtest(self, body: dict) -> dict:
            """极简情景测算：只做历史快照区间的条件化描述，不给买卖点位/收益承诺。"""
            hist = inst.db.price_history("XAU/USD", 200)
            if len(hist) < 3:
                return {"ok": False, "message": "历史快照不足（需至少 3 次采集），请先多运行几轮"}
            vals = [h["price"] for h in hist if h["price"]]
            lo, hi, first, last = min(vals), max(vals), vals[0], vals[-1]
            return {"ok": True, "simulated": True, "samples": len(vals),
                    "range_low": lo, "range_high": hi,
                    "period_change_pct": round((last - first) / first * 100, 3) if first else None,
                    "note": "基于本端已落库的 XAU/USD 快照做的区间描述，非策略回测、非收益测算；"
                            "样本量小、未计点差与手续费、未做样本外检验，存在严重过拟合风险，不预示未来收益。",
                    "disclaimer": DISCLAIMER}

    return Handler


HTTPD = None   # 当前 HTTP 服务实例，供窗口关闭后干净退出使用


def stop_http():
    """让 serve() 的 serve_forever 返回（在其它线程调用安全）。"""
    if HTTPD is not None:
        threading.Timer(0.3, HTTPD.shutdown).start()


def serve(inst: Instance):
    global HTTPD
    httpd = LocalHTTPServer((inst.host, inst.port), make_handler(inst))
    httpd.daemon_threads = True
    HTTPD = httpd
    print("日常小助手 已启动: http://%s:%d  (instance=%s)"
          % (inst.host, inst.port, inst.cfg.instance_id))
    if inst.api_token:
        shown = "127.0.0.1" if inst.host in ("0.0.0.0", "::") else inst.host
        print("局域网访问地址（需带令牌）: http://%s:%d/?token=%s" %
              (shown, inst.port, inst.api_token))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        HTTPD = None
        try:
            httpd.server_close()
        except Exception:
            pass
        try:
            sys.stdout.flush()
        except Exception:
            pass
        # serve_forever 只会在退出请求后返回；显式结束进程，避免残留非 daemon 线程锁住 exe
        os._exit(0)
        inst.scheduler.stop()
        httpd.server_close()
