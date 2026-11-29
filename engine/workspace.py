# -*- coding: utf-8 -*-
"""日常工作台、效率中心、知识库与游戏库的本地服务层。

本模块只读写本机数据：菜单偏好、待办、日程、便签、剪贴板、工作流、
知识库与游戏存档。不访问 Steam Web API，不执行任意 shell/Python。
"""
from __future__ import annotations

import copy
import hashlib
import html
import json
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid
import zipfile
from datetime import date, datetime, timedelta

from .util import iso_bj, now_bj, redact, short_hash

# ---------------- 菜单与页签 ----------------

MENU_DEFS = [
    {"key": "workbench", "name": "工作台", "icon": "⌂", "group": "首页", "desc": "今日、待办、日程、便签、剪贴板与快捷工具", "new": True, "home": True},
    {"key": "cockpit", "name": "总览", "icon": "▦", "group": "行情", "desc": "原行情驾驶舱，保留为可选首页"},
    {"key": "overview", "name": "黄金总览", "icon": "◉", "group": "行情", "desc": "金价、走势与研判"},
    {"key": "stocks", "name": "股市总览", "icon": "◫", "group": "行情", "desc": "全球指数、走势与研判"},
    {"key": "holding", "name": "持仓与交易", "icon": "◎", "group": "行情", "desc": "手工持仓与成本"},
    {"key": "daily", "name": "每日新闻", "icon": "▤", "group": "内容", "desc": "每日新闻、黄金、股市、军事新闻"},
    {"key": "history", "name": "时段新闻研判", "icon": "◷", "group": "内容", "desc": "历史区间新闻报告"},
    {"key": "multisite", "name": "多平台中心", "icon": "▥", "group": "内容", "desc": "内嵌官方页面与平台登录"},
    {"key": "tools", "name": "工具中心", "icon": "⚒", "group": "工具", "desc": "86 个本机与联网工具"},
    {"key": "productivity", "name": "效率中心", "icon": "⚡", "group": "效率", "desc": "工作流、剪贴板、截图、文件、邮件、会议"},
    {"key": "assistant", "name": "AI 助手", "icon": "✦", "group": "AI", "desc": "对话、上下文与受控工具调用"},
    {"key": "knowledge", "name": "知识库", "icon": "▣", "group": "AI", "desc": "本地文档检索与知识问答"},
    {"key": "entertainment", "name": "娱乐与生活", "icon": "◈", "group": "娱乐", "desc": "游戏库、存档、模组与截图墙"},
    {"key": "tasks", "name": "任务中心", "icon": "☷", "group": "系统", "desc": "后台任务与运行记录"},
    {"key": "settings", "name": "设置", "icon": "⚙", "group": "系统", "desc": "菜单开关、配置与数据管理", "locked": True},
]

TAB_DEFS = {
    "daily": [
        {"key": "daily.news", "name": "每日新闻（央视 + 热搜）", "desc": "央视新闻与互联网热搜"},
        {"key": "daily.brief", "name": "每日黄金（资讯与 AI 研判）", "desc": "财经资讯、金价与研判"},
        {"key": "daily.stock", "name": "每日股市（资讯与 AI 研判）", "desc": "全球股市资讯与研判"},
        {"key": "daily.mil", "name": "每日军事新闻（国内 + 国际）", "desc": "军事新闻汇总"},
    ],
    "productivity": [
        {"key": "productivity.workflow", "name": "工作流", "desc": "自由拖拽画布，串联工具与 AI"},
        {"key": "productivity.clipboard", "name": "剪贴板", "desc": "历史、搜索、收藏与暂停记录"},
        {"key": "productivity.capture", "name": "截图与 OCR", "desc": "区域截图、标注与文字识别"},
        {"key": "productivity.files", "name": "文件工作台", "desc": "批量重命名、重复文件与哈希"},
        {"key": "productivity.mail", "name": "邮件助手", "desc": "草稿、AI 起草与确认发送"},
        {"key": "productivity.meeting", "name": "会议记录", "desc": "录音、本地转写与纪要"},
    ],
    "knowledge": [
        {"key": "knowledge.docs", "name": "文档库", "desc": "导入、索引与管理本地文档"},
        {"key": "knowledge.ask", "name": "知识问答", "desc": "基于本地文档回答并附出处"},
    ],
    "entertainment": [
        {"key": "entertainment.games", "name": "游戏库与存档", "desc": "Steam 扫描、存档备份与截图墙"},
    ],
}


def default_prefs() -> dict:
    return {
        "version": 1,
        "home": "workbench",
        "menus": {
            "order": [m["key"] for m in MENU_DEFS],
            "enabled": {m["key"]: True for m in MENU_DEFS},
        },
        "tabs": {
            "order": {parent: [t["key"] for t in tabs] for parent, tabs in TAB_DEFS.items()},
            "enabled": {t["key"]: True for tabs in TAB_DEFS.values() for t in tabs},
        },
        "cards": {
            "order": ["brief", "todo", "calendar", "quickTools", "clipboard", "workflow", "market", "news"],
            "hidden": [],
            "sizes": {"brief": 2, "todo": 1, "calendar": 2, "quickTools": 1,
                      "clipboard": 1, "workflow": 1, "market": 1, "news": 3},
        },
        "hotkeys": {
            "commandPalette": "Ctrl+K", "clipboard": "Ctrl+Shift+V", "screenshot": "Ctrl+Alt+A",
            "newNote": "Ctrl+Alt+N", "showWindow": "Ctrl+Alt+Space",
        },
        "morningBrief": {"enabled": True, "time": "08:00"},
    }


class UIPrefs:
    def __init__(self, data_dir: str):
        self.path = os.path.join(data_dir, "ui_prefs.json")
        self.lock = threading.Lock()
        self._data = self._load()

    def _load(self) -> dict:
        raw = None
        try:
            if os.path.isfile(self.path):
                with open(self.path, "r", encoding="utf-8") as f:
                    raw = json.load(f)
        except Exception:
            raw = None
        d = self._normalize(raw)
        if raw != d:
            try:
                self._save(d)
            except Exception:
                pass
        return d

    @staticmethod
    def _normalize(raw) -> dict:
        d = default_prefs()
        if not isinstance(raw, dict):
            return d
        if isinstance(raw.get("home"), str) and raw["home"] in d["menus"]["enabled"]:
            d["home"] = raw["home"]
        menus = raw.get("menus") if isinstance(raw.get("menus"), dict) else {}
        enabled = menus.get("enabled") if isinstance(menus.get("enabled"), dict) else {}
        for k in d["menus"]["enabled"]:
            if k in enabled:
                d["menus"]["enabled"][k] = bool(enabled[k])
        d["menus"]["enabled"]["settings"] = True
        order = menus.get("order") if isinstance(menus.get("order"), list) else []
        known = [k for k in order if k in d["menus"]["enabled"]]
        d["menus"]["order"] = known + [k for k in d["menus"]["order"] if k not in known]
        tabs = raw.get("tabs") if isinstance(raw.get("tabs"), dict) else {}
        tab_enabled = tabs.get("enabled") if isinstance(tabs.get("enabled"), dict) else {}
        for k in d["tabs"]["enabled"]:
            if k in tab_enabled:
                d["tabs"]["enabled"][k] = bool(tab_enabled[k])
        cards = raw.get("cards") if isinstance(raw.get("cards"), dict) else {}
        known_cards = list(d["cards"]["order"])
        order = cards.get("order") if isinstance(cards.get("order"), list) else []
        kept = [x for x in order if x in known_cards]
        d["cards"]["order"] = kept + [x for x in known_cards if x not in kept]
        if isinstance(cards.get("hidden"), list):
            d["cards"]["hidden"] = [x for x in cards["hidden"] if x in known_cards]
        if isinstance(cards.get("sizes"), dict):
            for k, v in cards["sizes"].items():
                if k in known_cards and str(v) in ("1", "2", "3"):
                    d["cards"]["sizes"][k] = int(v)
        if isinstance(raw.get("hotkeys"), dict):
            for k in d["hotkeys"]:
                if isinstance(raw["hotkeys"].get(k), str) and raw["hotkeys"][k].strip():
                    d["hotkeys"][k] = raw["hotkeys"][k].strip()[:40]
        if isinstance(raw.get("morningBrief"), dict):
            d["morningBrief"]["enabled"] = bool(raw["morningBrief"].get("enabled", True))
            t = str(raw["morningBrief"].get("time") or "08:00")
            if re.match(r"^\d{1,2}:\d{2}$", t):
                d["morningBrief"]["time"] = t
        return d

    def _save(self, d: dict):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
        if os.path.isfile(self.path):
            try:
                shutil.copy2(self.path, self.path + ".bak")
            except OSError:
                pass
        os.replace(tmp, self.path)

    def get(self) -> dict:
        with self.lock:
            return copy.deepcopy(self._data)

    def update(self, patch: dict) -> dict:
        with self.lock:
            d = copy.deepcopy(self._data)
            if isinstance(patch.get("home"), str) and patch["home"] in d["menus"]["enabled"]:
                d["home"] = patch["home"]
            pmenus = patch.get("menus") if isinstance(patch.get("menus"), dict) else {}
            if isinstance(pmenus.get("enabled"), dict):
                for k, v in pmenus["enabled"].items():
                    if k in d["menus"]["enabled"]:
                        d["menus"]["enabled"][k] = bool(v)
            if isinstance(pmenus.get("order"), list):
                order = [x for x in pmenus["order"] if x in d["menus"]["enabled"]]
                d["menus"]["order"] = order + [x for x in d["menus"]["order"] if x not in order]
            ptabs = patch.get("tabs") if isinstance(patch.get("tabs"), dict) else {}
            if isinstance(ptabs.get("enabled"), dict):
                for k, v in ptabs["enabled"].items():
                    if k in d["tabs"]["enabled"]:
                        d["tabs"]["enabled"][k] = bool(v)
            pcards = patch.get("cards") if isinstance(patch.get("cards"), dict) else {}
            if isinstance(pcards.get("order"), list):
                order = [x for x in pcards["order"] if x in d["cards"]["order"]]
                d["cards"]["order"] = order + [x for x in d["cards"]["order"] if x not in order]
            if isinstance(pcards.get("hidden"), list):
                d["cards"]["hidden"] = [x for x in pcards["hidden"] if x in d["cards"]["order"]]
            if isinstance(pcards.get("sizes"), dict):
                for k, v in pcards["sizes"].items():
                    if k in d["cards"]["order"] and str(v) in ("1", "2", "3"):
                        d["cards"]["sizes"][k] = int(v)
            if isinstance(patch.get("hotkeys"), dict):
                for k, v in patch["hotkeys"].items():
                    if k in d["hotkeys"] and str(v).strip():
                        d["hotkeys"][k] = str(v).strip()[:40]
            if isinstance(patch.get("morningBrief"), dict):
                mb = dict(d["morningBrief"])
                mb.update({k: v for k, v in patch["morningBrief"].items() if k in ("enabled", "time")})
                d["morningBrief"] = mb
            d["menus"]["enabled"]["settings"] = True
            self._save(d)
            self._data = d
            return copy.deepcopy(d)

    def reset(self) -> dict:
        with self.lock:
            d = default_prefs()
            self._save(d)
            self._data = d
            return copy.deepcopy(d)


# ---------------- 待办 / 日程 / 便签 / 剪贴板 ----------------

SENSITIVE_RE = re.compile(
    r"(?<!\d)(1[3-9]\d{9})(?!\d)|(?<!\d)(\d{17}[\dXx])(?!\d)|"
    r"(?<!\d)(\d{16,19})(?!\d)|[\w.+-]+@[\w-]+\.[\w.-]+")


def _today_bounds() -> tuple[str, str]:
    d = date.today()
    return d.isoformat(), (d + timedelta(days=1)).isoformat()


class WorkStore:
    def __init__(self, db, data_dir: str, analyzer=None, mailer=None, logger=None):
        self.db = db
        self.data_dir = data_dir
        self.analyzer = analyzer
        self.mailer = mailer
        self.log = logger

    # ---- 待办 ----
    def list_todos(self, view: str = "today") -> list[dict]:
        today, tomorrow = _today_bounds()
        now = now_bj().strftime("%Y-%m-%dT%H:%M")
        if view == "done":
            rows = self.db.rows("SELECT * FROM todo WHERE status='done' ORDER BY completed_at DESC LIMIT 120")
        elif view == "all":
            rows = self.db.rows("SELECT * FROM todo WHERE status!='canceled' ORDER BY status, due_at IS NULL, due_at, id DESC LIMIT 300")
        elif view == "overdue":
            rows = self.db.rows("SELECT * FROM todo WHERE status NOT IN ('done','canceled') AND due_at IS NOT NULL AND due_at<? ORDER BY due_at", (now,))
        elif view == "week":
            end = (date.today() + timedelta(days=7)).isoformat()
            rows = self.db.rows("SELECT * FROM todo WHERE status NOT IN ('done','canceled') AND due_at>=? AND due_at<? ORDER BY due_at", (today, end))
        else:
            rows = self.db.rows("SELECT * FROM todo WHERE status NOT IN ('done','canceled') AND (due_at IS NULL OR due_at<?) ORDER BY due_at IS NULL, due_at, important DESC, id DESC LIMIT 200", (tomorrow,))
        for r in rows:
            r["subtasks"] = self.db.rows("SELECT * FROM todo_subtask WHERE todo_id=? ORDER BY sort_order, id", (r["id"],))
        return rows

    def add_todo(self, d: dict) -> dict:
        title = str(d.get("title") or "").strip()
        if not title:
            return {"ok": False, "message": "待办标题不能为空"}
        ts = iso_bj()
        with self.db.conn() as c:
            cur = c.execute(
                "INSERT INTO todo(title,notes,project_id,priority,important,urgent,due_at,remind_at,"
                "repeat,status,tags,created_at,updated_at,sort_order) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (title[:200], str(d.get("notes") or "")[:4000], d.get("project_id"),
                 str(d.get("priority") or "P2"), bool(d.get("important")), bool(d.get("urgent")),
                 str(d.get("due_at") or "") or None, str(d.get("remind_at") or "") or None,
                 str(d.get("repeat") or "none"), "todo", str(d.get("tags") or ""), ts, ts,
                 int(d.get("sort_order") or 0)))
            c.commit()
            rid = cur.lastrowid
        return {"ok": True, "id": rid, "todo": self.db.one("SELECT * FROM todo WHERE id=?", (rid,))}

    def update_todo(self, rid: int, d: dict) -> dict:
        allowed = ("title", "notes", "project_id", "priority", "important", "urgent", "due_at",
                   "remind_at", "repeat", "status", "tags", "completed_at", "sort_order")
        sets, vals = [], []
        for k in allowed:
            if k in d:
                sets.append(k + "=?")
                vals.append(d[k])
        if not sets:
            return {"ok": False, "message": "没有可更新字段"}
        sets.append("updated_at=?")
        vals.append(iso_bj())
        if d.get("status") == "done":
            sets.append("completed_at=?")
            vals.append(iso_bj())
        vals.append(rid)
        with self.db.conn() as c:
            c.execute("UPDATE todo SET " + ",".join(sets) + " WHERE id=?", vals)
            c.commit()
        return {"ok": True, "todo": self.db.one("SELECT * FROM todo WHERE id=?", (rid,))}

    def delete_todo(self, rid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM todo WHERE id=?", (rid,))
            c.execute("DELETE FROM todo_subtask WHERE todo_id=?", (rid,))
            c.commit()
        return {"ok": True}

    def add_subtask(self, todo_id: int, title: str) -> dict:
        if not str(title or "").strip():
            return {"ok": False, "message": "子任务不能为空"}
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO todo_subtask(todo_id,title,done,sort_order) VALUES(?,?,0,0)",
                            (todo_id, str(title).strip()[:200]))
            c.commit()
            return {"ok": True, "id": cur.lastrowid}

    def toggle_subtask(self, sid: int, done: bool) -> dict:
        with self.db.conn() as c:
            c.execute("UPDATE todo_subtask SET done=? WHERE id=?", (bool(done), sid))
            c.commit()
        return {"ok": True}

    # ---- 日程 ----
    def list_events(self, start: str = "", end: str = "") -> list[dict]:
        if start and end:
            return self.db.rows("SELECT * FROM calendar_event WHERE start_at>=? AND start_at<? ORDER BY start_at", (start, end))
        return self.db.rows("SELECT * FROM calendar_event WHERE start_at>=? ORDER BY start_at LIMIT 100",
                            (date.today().isoformat(),))

    def add_event(self, d: dict) -> dict:
        title = str(d.get("title") or "").strip()
        start = str(d.get("start_at") or "").strip()
        if not title or not start:
            return {"ok": False, "message": "日程标题和开始时间不能为空"}
        with self.db.conn() as c:
            cur = c.execute(
                "INSERT INTO calendar_event(title,start_at,end_at,all_day,location,notes,color,"
                "remind_offsets,repeat,todo_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (title[:200], start, str(d.get("end_at") or "") or None, bool(d.get("all_day")),
                 str(d.get("location") or "")[:300], str(d.get("notes") or "")[:4000],
                 str(d.get("color") or "blue"), str(d.get("remind_offsets") or ""),
                 str(d.get("repeat") or "none"), d.get("todo_id"), iso_bj(), iso_bj()))
            c.commit()
            return {"ok": True, "id": cur.lastrowid}
        return {"ok": False, "message": "写入失败"}

    def update_event(self, rid: int, d: dict) -> dict:
        allowed = ("title", "start_at", "end_at", "all_day", "location", "notes", "color",
                   "remind_offsets", "repeat", "todo_id")
        sets, vals = [], []
        for k in allowed:
            if k in d:
                sets.append(k + "=?")
                vals.append(d[k])
        if not sets:
            return {"ok": False, "message": "没有可更新字段"}
        sets.append("updated_at=?")
        vals.extend([iso_bj(), rid])
        with self.db.conn() as c:
            c.execute("UPDATE calendar_event SET " + ",".join(sets) + " WHERE id=?", vals)
            c.commit()
        return {"ok": True}

    def delete_event(self, rid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM calendar_event WHERE id=?", (rid,))
            c.commit()
        return {"ok": True}

    # ---- 便签 ----
    def list_notes(self, q: str = "") -> list[dict]:
        if q:
            like = "%" + q + "%"
            return self.db.rows("SELECT * FROM note WHERE title LIKE ? OR content LIKE ? ORDER BY pinned DESC, updated_at DESC LIMIT 100", (like, like))
        return self.db.rows("SELECT * FROM note ORDER BY pinned DESC, updated_at DESC LIMIT 100")

    def add_note(self, d: dict) -> dict:
        ts = iso_bj()
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO note(title,content,color,pinned,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                            (str(d.get("title") or "无标题")[:120], str(d.get("content") or "")[:50000],
                             str(d.get("color") or "yellow"), bool(d.get("pinned")), ts, ts))
            c.commit()
            return {"ok": True, "id": cur.lastrowid}

    def update_note(self, rid: int, d: dict) -> dict:
        sets, vals = [], []
        for k in ("title", "content", "color", "pinned"):
            if k in d:
                sets.append(k + "=?")
                vals.append(d[k])
        if not sets:
            return {"ok": False, "message": "没有可更新字段"}
        sets.append("updated_at=?")
        vals.extend([iso_bj(), rid])
        with self.db.conn() as c:
            c.execute("UPDATE note SET " + ",".join(sets) + " WHERE id=?", vals)
            c.commit()
        return {"ok": True}

    def delete_note(self, rid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM note WHERE id=?", (rid,))
            c.commit()
        return {"ok": True}

    # ---- 剪贴板 ----
    def list_clipboard(self, q: str = "", kind: str = "", limit: int = 60) -> list[dict]:
        sql, args = "SELECT * FROM clipboard_item WHERE 1=1", []
        if kind:
            sql += " AND kind=?"
            args.append(kind)
        if q:
            sql += " AND (content LIKE ? OR preview LIKE ?)"
            args.extend(["%" + q + "%", "%" + q + "%"])
        sql += " ORDER BY pinned DESC, id DESC LIMIT ?"
        args.append(max(1, min(200, int(limit))))
        return self.db.rows(sql, tuple(args))

    def add_clipboard(self, content: str, kind: str = "text", path: str = "") -> dict:
        content = str(content or "")
        if not content.strip():
            return {"ok": False, "message": "剪贴板内容为空"}
        content = content[:100000]
        prev = self.db.one("SELECT id,content FROM clipboard_item ORDER BY id DESC LIMIT 1")
        if prev and prev.get("content") == content:
            with self.db.conn() as c:
                c.execute("UPDATE clipboard_item SET updated_at=?,created_at=? WHERE id=?",
                          (iso_bj(), iso_bj(), prev["id"]))
                c.commit()
            return {"ok": True, "id": prev["id"], "dedup": True}
        preview = re.sub(r"\s+", " ", content).strip()[:150]
        sens = bool(SENSITIVE_RE.search(content))
        ts = iso_bj()
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO clipboard_item(kind,content,preview,path,sensitive,favorite,pinned,created_at,updated_at) "
                            "VALUES(?,?,?,?,?,0,0,?,?)",
                            (kind, content, preview, path, sens, ts, ts))
            c.commit()
            rid = cur.lastrowid
        # 上限 200 条
        with self.db.conn() as c:
            ids = [r[0] for r in c.execute("SELECT id FROM clipboard_item ORDER BY id DESC LIMIT -1 OFFSET 200").fetchall()]
            if ids:
                c.execute("DELETE FROM clipboard_item WHERE id IN (%s)" % ",".join(str(x) for x in ids))
            c.commit()
        return {"ok": True, "id": rid, "sensitive": sens}

    def set_clipboard_flag(self, rid: int, field: str, value: bool) -> dict:
        if field not in ("favorite", "pinned"):
            return {"ok": False, "message": "不支持的字段"}
        with self.db.conn() as c:
            c.execute("UPDATE clipboard_item SET %s=? WHERE id=?" % field, (bool(value), rid))
            c.commit()
        return {"ok": True}

    def delete_clipboard(self, rid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM clipboard_item WHERE id=?", (rid,))
            c.commit()
        return {"ok": True}

    def clear_clipboard(self) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM clipboard_item")
            c.commit()
        return {"ok": True}

    # ---- 工作台汇总 ----
    def summary(self) -> dict:
        today, tomorrow = _today_bounds()
        now = now_bj().strftime("%Y-%m-%dT%H:%M")
        counts = {
            "today": self.db.one("SELECT COUNT(*) AS n FROM todo WHERE status NOT IN ('done','canceled') AND (due_at IS NULL OR due_at<?)", (tomorrow,))["n"],
            "overdue": self.db.one("SELECT COUNT(*) AS n FROM todo WHERE status NOT IN ('done','canceled') AND due_at IS NOT NULL AND due_at<?", (now,))["n"],
            "done_today": self.db.one("SELECT COUNT(*) AS n FROM todo WHERE status='done' AND completed_at LIKE ?", (today + "%",))["n"],
        }
        next_todo = self.db.one("SELECT id,title,due_at,priority FROM todo WHERE status NOT IN ('done','canceled') AND due_at IS NOT NULL ORDER BY due_at LIMIT 1")
        events = self.db.rows("SELECT id,title,start_at,end_at,all_day,location FROM calendar_event WHERE start_at>=? AND start_at<? ORDER BY start_at LIMIT 8",
                              (today, (date.today() + timedelta(days=4)).isoformat()))
        return {
            "ok": True,
            "counts": counts,
            "next_todo": next_todo,
            "todos": self.list_todos("today")[:8],
            "events": events,
            "clipboard": self.list_clipboard(limit=6),
            "notes": self.list_notes()[:5],
            "workflows": self.list_workflows()[:5],
        }

    # ---- 工作流 ----
    WORKFLOW_NODE_TYPES = {
        "trigger.manual": "手动触发", "trigger.hotkey": "快捷键触发",
        "tool": "工具节点", "ai": "AI 处理", "io.input": "输入", "io.output": "输出",
        "logic.condition": "条件判断", "logic.merge": "合并", "data.set": "变量赋值",
        "human.confirm": "人工确认", "comm.email": "发送邮件", "note": "注释",
        "trigger.file": "文件触发", "trigger.schedule": "定时触发", "subflow": "子流程", "loop": "循环",
    }

    def seed_workflows(self):
        if self.db.one("SELECT COUNT(*) AS n FROM workflow_template")["n"]:
            return
        seeds = [
            ("截图转文字并翻译", "截图 → OCR → 翻译 → 保存",
             [("n1", "trigger.manual", "开始", 40, 140), ("n2", "io.input", "选择截图", 300, 140),
              ("n3", "tool", "OCR 识别", 560, 140), ("n4", "ai", "翻译为英文", 820, 140),
              ("n5", "io.output", "保存结果", 1080, 140)],
             [("n1", "n2", "text"), ("n2", "n3", "image"), ("n3", "n4", "text"), ("n4", "n5", "text")]),
            ("图片上架流水线", "目录输入 → 压缩 → 水印 → 重命名 → 输出",
             [("n1", "trigger.manual", "开始", 40, 140), ("n2", "io.input", "输入目录", 300, 140),
              ("n3", "tool", "图片压缩", 560, 140), ("n4", "tool", "添加水印", 820, 140),
              ("n5", "tool", "批量重命名", 1080, 140), ("n6", "io.output", "输出目录", 1340, 140)],
             [("n1", "n2", "folder"), ("n2", "n3", "folder"), ("n3", "n4", "folder"), ("n4", "n5", "folder"), ("n5", "n6", "folder")]),
            ("录音转纪要", "录音 → 本地转写 → AI 摘要 → 提取待办 → 邮件",
             [("n1", "trigger.manual", "开始", 40, 140), ("n2", "io.input", "录音文件", 300, 140),
              ("n3", "tool", "本地转写", 560, 140), ("n4", "ai", "生成纪要", 820, 140),
              ("n5", "human.confirm", "确认待办", 1080, 140), ("n6", "comm.email", "发送纪要", 1340, 140)],
             [("n1", "n2", "file"), ("n2", "n3", "file"), ("n3", "n4", "text"), ("n4", "n5", "json"), ("n5", "n6", "text")]),
            ("长文变多平台文案", "文本 → AI 改写 → 三平台版本 → 敏感词检查 → 复制",
             [("n1", "trigger.manual", "开始", 40, 140), ("n2", "io.input", "输入长文", 300, 140),
              ("n3", "ai", "小红书版本", 560, 80), ("n4", "ai", "公众号版本", 560, 200),
              ("n5", "ai", "短视频口播", 560, 320), ("n6", "logic.merge", "合并版本", 820, 200),
              ("n7", "tool", "敏感词检查", 1080, 200), ("n8", "io.output", "复制结果", 1340, 200)],
             [("n1", "n2", "text"), ("n2", "n3", "text"), ("n2", "n4", "text"), ("n2", "n5", "text"),
              ("n3", "n6", "text"), ("n4", "n6", "text"), ("n5", "n6", "text"), ("n6", "n7", "text"), ("n7", "n8", "text")]),
            ("文件整理", "目录 → 按类型归档 → 重命名 → 生成清单 → 输出",
             [("n1", "trigger.manual", "开始", 40, 140), ("n2", "io.input", "选择目录", 300, 140),
              ("n3", "tool", "按类型归档", 560, 140), ("n4", "tool", "批量重命名", 820, 140),
              ("n5", "data.set", "生成清单", 1080, 140), ("n6", "io.output", "保存清单", 1340, 140)],
             [("n1", "n2", "folder"), ("n2", "n3", "folder"), ("n3", "n4", "folder"), ("n4", "n5", "json"), ("n5", "n6", "json")]),
        ]
        ts = iso_bj()
        with self.db.conn() as c:
            for name, desc, nodes, edges in seeds:
                ns = []
                for i, (nid, ntype, nname, x, y) in enumerate(nodes):
                    cfg = {}
                    if ntype == "ai":
                        cfg = {"prompt": "请处理输入内容：{{input}}", "system": "你是严谨的办公助手。"}
                    if ntype == "io.input":
                        cfg = {"value": ""}
                    if ntype == "io.output":
                        cfg = {"path": "workflow-output"}
                    if ntype == "tool":
                        cfg = {"tool_id": nname, "note": "工具节点由工具中心执行"}
                    ns.append({"id": nid, "type": ntype, "name": nname, "x": x, "y": y,
                               "w": 220, "h": 96, "config": cfg})
                es = []
                for i, (a, b, port) in enumerate(edges):
                    es.append({"id": "e%d" % (i + 1), "from": a, "fromPort": port, "to": b, "toPort": port})
                graph = {"nodes": ns, "edges": es, "viewport": {"x": 0, "y": 0, "zoom": 1}}
                c.execute("INSERT INTO workflow_template(name,description,graph_json,version,created_at,updated_at) VALUES(?,?,?,1,?,?)",
                          (name, desc, json.dumps(graph, ensure_ascii=False), ts, ts))
            c.commit()

    def list_workflows(self) -> list[dict]:
        self.seed_workflows()
        rows = self.db.rows("SELECT id,name,description,version,created_at,updated_at FROM workflow_template ORDER BY updated_at DESC,id")
        for r in rows:
            r["graph"] = None
        return rows

    def get_workflow(self, wid: int) -> dict:
        r = self.db.one("SELECT * FROM workflow_template WHERE id=?", (wid,))
        if not r:
            return {"ok": False, "message": "工作流不存在"}
        try:
            r["graph"] = json.loads(r.get("graph_json") or "{}")
        except Exception:
            r["graph"] = {"nodes": [], "edges": [], "viewport": {"x": 0, "y": 0, "zoom": 1}}
        return {"ok": True, "workflow": r}

    def save_workflow(self, wid: int, d: dict) -> dict:
        graph = d.get("graph") or {"nodes": [], "edges": []}
        v = self.validate_graph(graph)
        if not v.get("ok"):
            return v
        ts = iso_bj()
        with self.db.conn() as c:
            if wid:
                if not c.execute("SELECT 1 FROM workflow_template WHERE id=?", (wid,)).fetchone():
                    return {"ok": False, "message": "工作流不存在，可能已被删除"}
                c.execute("UPDATE workflow_template SET name=?,description=?,graph_json=?,version=version+1,updated_at=? WHERE id=?",
                          (str(d.get("name") or "未命名工作流")[:120], str(d.get("description") or "")[:500],
                           json.dumps(graph, ensure_ascii=False), ts, wid))
            else:
                cur = c.execute("INSERT INTO workflow_template(name,description,graph_json,version,created_at,updated_at) VALUES(?,?,?,1,?,?)",
                                (str(d.get("name") or "未命名工作流")[:120], str(d.get("description") or "")[:500],
                                 json.dumps(graph, ensure_ascii=False), ts, ts))
                wid = cur.lastrowid
            c.commit()
        return {"ok": True, "id": wid}

    def delete_workflow(self, wid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM workflow_template WHERE id=?", (wid,))
            c.commit()
        return {"ok": True}

    def validate_graph(self, graph: dict) -> dict:
        nodes = graph.get("nodes") if isinstance(graph.get("nodes"), list) else []
        edges = graph.get("edges") if isinstance(graph.get("edges"), list) else []
        if not nodes:
            return {"ok": False, "message": "画布为空，至少需要一个节点"}
        ids = [str(n.get("id") or "") for n in nodes]
        if any(not x for x in ids) or len(set(ids)) != len(ids):
            return {"ok": False, "message": "节点 id 为空或重复"}
        for n in nodes:
            if n.get("type") not in self.WORKFLOW_NODE_TYPES:
                return {"ok": False, "message": "未知节点类型：%s" % n.get("type")}
        adj = {x: [] for x in ids}
        for e in edges:
            a, b = str(e.get("from") or ""), str(e.get("to") or "")
            if a not in adj or b not in adj:
                return {"ok": False, "message": "连线指向不存在的节点"}
            if a == b:
                return {"ok": False, "message": "节点不能连向自己"}
            adj[a].append(b)
        seen, stack = set(), set()

        def dfs(x):
            if x in stack:
                return False
            if x in seen:
                return True
            stack.add(x)
            for y in adj[x]:
                if not dfs(y):
                    return False
            stack.discard(x)
            seen.add(x)
            return True

        for x in ids:
            if not dfs(x):
                return {"ok": False, "message": "连线形成环，请调整流程"}
        return {"ok": True}

    def run_workflow(self, wid: int, node_id: str = "") -> dict:
        r = self.get_workflow(wid)
        if not r.get("ok"):
            return r
        wf = r["workflow"]
        graph = wf.get("graph") or {}
        v = self.validate_graph(graph)
        if not v.get("ok"):
            return v
        nodes = {str(n["id"]): n for n in graph.get("nodes") or []}
        edges = graph.get("edges") or []
        start = node_id or next((x for x, n in nodes.items()
                                 if str(n.get("type") or "").startswith("trigger.")), "")
        if not start:
            incoming = {str(e.get("to") or "") for e in edges}
            start = next((x for x in nodes if x not in incoming), "")
        if start not in nodes:
            return {"ok": False, "message": "没有可运行的起点节点"}
        ctx = {}
        logs = []
        ts = iso_bj()

        def render(s):
            def sub(m):
                key = m.group(1).strip()
                val = ctx.get(key, "")
                if isinstance(val, (dict, list)):
                    return json.dumps(val, ensure_ascii=False)
                return str(val)
            return re.sub(r"\{\{\s*([\w.\-]+)\s*\}\}", sub, str(s or ""))

        queue = [start]
        seen = []
        while queue:
            nid = queue.pop(0)
            if nid in seen:
                continue
            seen.append(nid)
            n = nodes.get(nid)
            if not n:
                continue
            typ = n.get("type")
            cfg = n.get("config") or {}
            t0 = time.time()
            status, out, err = "ok", "", ""
            try:
                if typ == "trigger.manual" or typ == "trigger.hotkey":
                    out = "手动触发"
                elif typ == "io.input":
                    out = render(cfg.get("value") or "")
                elif typ == "data.set":
                    out = render(cfg.get("value") or "")
                    ctx[str(cfg.get("name") or "value")] = out
                elif typ == "ai":
                    if not self.analyzer:
                        raise RuntimeError("AI 服务未初始化")
                    system = render(cfg.get("system") or "你是严谨的办公助手。")
                    user = render(cfg.get("prompt") or "请处理：{{input}}")
                    ai = self.analyzer.summarize(system, user, max_tokens=int(cfg.get("max_tokens") or 1200))
                    if not ai.get("ok"):
                        raise RuntimeError(ai.get("reason") or "AI 调用失败")
                    out = ai.get("text") or ""
                elif typ == "logic.condition":
                    left = render(cfg.get("left") or "")
                    right = render(cfg.get("right") or "")
                    op = str(cfg.get("op") or "contains")
                    if op == "eq":
                        okv = left == right
                    elif op == "neq":
                        okv = left != right
                    elif op == "empty":
                        okv = not left.strip()
                    else:
                        okv = right in left
                    out = str(okv).lower()
                elif typ == "logic.merge":
                    vals = [ctx.get(k) for k in cfg.get("vars") or []]
                    out = "\n".join(str(x) for x in vals if x)
                elif typ == "io.output":
                    target = render(cfg.get("path") or "workflow-output")
                    root = os.path.abspath(os.path.join(self.data_dir, "workflow-output"))
                    if not os.path.isabs(target):
                        target = os.path.join(root, date.today().strftime("%Y%m%d") + "-" + target)
                    target = os.path.abspath(target)
                    if not target.lower().endswith(".txt"):
                        target += ".txt"
                    target = os.path.abspath(target)
                    if not target.startswith(root + os.sep):
                        raise RuntimeError("输出路径必须在 data\\workflow-output 内")
                    os.makedirs(os.path.dirname(target), exist_ok=True)
                    with open(target, "w", encoding="utf-8") as f:
                        f.write(render(cfg.get("value") or ctx.get("input") or out))
                    out = target
                elif typ == "human.confirm":
                    out = "等待人工确认"
                    status = "pending"
                elif typ == "comm.email":
                    if not self.mailer:
                        raise RuntimeError("邮件服务未初始化")
                    s = self.mailer._settings()
                    s["to"] = [x.strip() for x in str(render(cfg.get("to") or ",".join(s.get("to") or []))).split(",") if x.strip()]
                    s["cc"] = [x.strip() for x in str(render(cfg.get("cc") or "")).split(",") if x.strip()]
                    subj = render(cfg.get("subject") or "工作流邮件")
                    body = render(cfg.get("body") or "")
                    if not cfg.get("confirmed"):
                        out = "等待确认后发送"
                        status = "pending"
                    else:
                        mr = self.mailer._deliver(subj, body, "", s, report_id=None, kind="workflow",
                                                 report_meta={"report_type": "workflow", "report_date": date.today().isoformat()})
                        if not mr.get("ok"):
                            raise RuntimeError(mr.get("message") or "发送失败")
                        out = "已发送"
                elif typ == "note":
                    out = "注释节点"
                elif typ == "tool":
                    out = "工具节点：%s（请在工具中心执行或在属性面板填写输出）" % (cfg.get("tool_id") or "未指定")
                else:
                    out = "节点类型 %s 暂只支持保存" % typ
                if status == "ok" and out:
                    ctx[nid] = out
                    ctx["input"] = out
            except Exception as e:
                status, err = "error", "%s: %s" % (type(e).__name__, str(e)[:300])
            logs.append({"node_id": nid, "name": n.get("name") or nid, "status": status,
                         "output": str(out)[:4000], "error": err, "ms": int((time.time() - t0) * 1000)})
            if status == "error":
                break
            if status == "pending":
                break
            for e in edges:
                if str(e.get("from")) == nid:
                    to = str(e.get("to"))
                    if typ == "logic.condition":
                        branch = str(e.get("fromPort") or "")
                        if branch and branch != out:
                            continue
                    queue.append(to)
        status = "ok"
        if any(x["status"] == "error" for x in logs):
            status = "error"
        elif any(x["status"] == "pending" for x in logs):
            status = "pending"
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO workflow_run(template_id,status,started_at,finished_at,node_runs_json,result_json,error) VALUES(?,?,?,?,?,?,?)",
                            (wid, status, ts, iso_bj(), json.dumps(logs, ensure_ascii=False), "{}",
                             next((x["error"] for x in logs if x["error"]), "")))
            c.commit()
            run_id = cur.lastrowid
        return {"ok": status != "error", "status": status, "run_id": run_id,
                "logs": logs, "message": "运行完成" if status == "ok" else ("需要人工确认" if status == "pending" else "运行失败")}


# ---------------- 剪贴板监听 ----------------

class ClipboardWatcher:
    """Windows 文本剪贴板轮询；只在本机内存中比对，不联网。"""

    def __init__(self, store: WorkStore, logger=None):
        self.store = store
        self.log = logger
        self.paused = False
        self._last = ""
        self._stop = False

    @staticmethod
    def read_text() -> str:
        try:
            import ctypes
            from ctypes import wintypes
            user32 = ctypes.windll.user32
            kernel32 = ctypes.windll.kernel32
            # 64 位下必须声明句柄返回值，否则默认 c_int 会截断剪贴板句柄
            user32.OpenClipboard.argtypes = [ctypes.c_void_p]
            user32.OpenClipboard.restype = wintypes.BOOL
            user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
            user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
            user32.GetClipboardData.argtypes = [wintypes.UINT]
            user32.GetClipboardData.restype = ctypes.c_void_p
            kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
            kernel32.GlobalLock.restype = ctypes.c_void_p
            kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
            kernel32.GlobalUnlock.restype = wintypes.BOOL
            user32.CloseClipboard.restype = wintypes.BOOL
            if not user32.OpenClipboard(None):
                return ""
            try:
                if not user32.IsClipboardFormatAvailable(13):  # CF_UNICODETEXT
                    return ""
                h = user32.GetClipboardData(13)
                if not h:
                    return ""
                ptr = kernel32.GlobalLock(h)
                if not ptr:
                    return ""
                try:
                    return ctypes.wstring_at(ptr)
                finally:
                    kernel32.GlobalUnlock(h)
            finally:
                user32.CloseClipboard()
        except Exception:
            return ""

    def loop(self):
        while not self._stop:
            time.sleep(1.0)
            if self.paused:
                continue
            try:
                txt = self.read_text()
                if txt and txt != self._last:
                    self._last = txt
                    self.store.add_clipboard(txt, "text")
            except Exception:
                pass

    def start(self):
        if os.name != "nt":
            return
        # 启动前已在剪贴板里的内容不补记，避免把启动前的密码/验证码带入历史
        try:
            self._last = self.read_text()
        except Exception:
            self._last = ""
        threading.Thread(target=self.loop, name="clipboard-watcher", daemon=True).start()

    def stop(self):
        self._stop = True


# ---------------- 知识库 ----------------

class KnowledgeStore:
    def __init__(self, data_dir: str, analyzer=None):
        self.data_dir = data_dir
        self.root = os.path.join(data_dir, "knowledge")
        os.makedirs(self.root, exist_ok=True)
        self.path = os.path.join(data_dir, "knowledge.db")
        self.analyzer = analyzer
        self.lock = threading.Lock()
        with sqlite3.connect(self.path) as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS knowledge_collection(
              id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, created_at TEXT);
            CREATE TABLE IF NOT EXISTS knowledge_doc(
              id INTEGER PRIMARY KEY AUTOINCREMENT, collection TEXT, title TEXT, path TEXT,
              size INTEGER, status TEXT, chars INTEGER, indexed_at TEXT, created_at TEXT);
            CREATE TABLE IF NOT EXISTS knowledge_chunk(
              id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id INTEGER, idx INTEGER, page INTEGER,
              text TEXT);
            CREATE INDEX IF NOT EXISTS idx_kchunk_doc ON knowledge_chunk(doc_id);
            """)
            c.execute("INSERT OR IGNORE INTO knowledge_collection(name,created_at) VALUES('我的文档',?)", (iso_bj(),))
            c.commit()

    def _conn(self):
        c = sqlite3.connect(self.path, timeout=15)
        c.row_factory = sqlite3.Row
        return c

    def list_docs(self, collection: str = "") -> list[dict]:
        with self._conn() as c:
            if collection:
                rows = c.execute("SELECT * FROM knowledge_doc WHERE collection=? ORDER BY id DESC", (collection,)).fetchall()
            else:
                rows = c.execute("SELECT * FROM knowledge_doc ORDER BY id DESC").fetchall()
            return [dict(r) for r in rows]

    def collections(self) -> list[str]:
        with self._conn() as c:
            return [r[0] for r in c.execute("SELECT name FROM knowledge_collection ORDER BY id").fetchall()]

    def add_collection(self, name: str) -> dict:
        name = str(name or "").strip()
        if not name:
            return {"ok": False, "message": "集合名不能为空"}
        with self._conn() as c:
            c.execute("INSERT OR IGNORE INTO knowledge_collection(name,created_at) VALUES(?,?)", (name, iso_bj()))
            c.commit()
        return {"ok": True}

    @staticmethod
    def _extract(path: str) -> tuple[str, str]:
        ext = os.path.splitext(path)[1].lower()
        if ext in (".txt", ".md", ".markdown", ".csv", ".log"):
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                return f.read(), ""
        if ext in (".html", ".htm"):
            with open(path, "r", encoding="utf-8", errors="ignore") as f:
                raw = f.read()
            text = re.sub(r"(?is)<(script|style).*?>.*?</\1>", " ", raw)
            text = re.sub(r"(?s)<[^>]+>", " ", text)
            return html.unescape(re.sub(r"\s+", " ", text)), ""
        if ext == ".docx":
            import zipfile
            with zipfile.ZipFile(path) as z:
                xml = z.read("word/document.xml").decode("utf-8", "ignore")
            text = re.sub(r"(?s)<[^>]+>", " ", xml)
            return html.unescape(re.sub(r"\s+", " ", text)), ""
        if ext == ".pdf":
            try:
                from pypdf import PdfReader
            except Exception:
                try:
                    from PyPDF2 import PdfReader
                except Exception:
                    return "", "未安装 PDF 解析库（pypdf / PyPDF2）"
            reader = PdfReader(path)
            parts = []
            for i, pg in enumerate(reader.pages):
                t = (pg.extract_text() or "").strip()
                if t:
                    parts.append("[第%d页] %s" % (i + 1, t))
            if not parts:
                return "", "PDF 没有可提取文字（扫描版 PDF 需 OCR，本期未接入）"
            return "\n\n".join(parts), ""
        return "", "不支持的文件类型：%s" % ext

    def import_file(self, path: str, collection: str = "我的文档") -> dict:
        path = os.path.abspath(str(path or ""))
        if not os.path.isfile(path):
            return {"ok": False, "message": "文件不存在"}
        if os.path.getsize(path) > 50 * 1024 * 1024:
            return {"ok": False, "message": "单文件不能超过 50MB"}
        try:
            text, err = self._extract(path)
        except Exception as e:
            return {"ok": False, "message": "解析失败：%s: %s" % (type(e).__name__, str(e)[:160])}
        if err:
            return {"ok": False, "message": err}
        text = (text or "").strip()
        if not text:
            return {"ok": False, "message": "没有提取到正文（扫描版 PDF 需 OCR，本期未接入）"}
        safe_col = re.sub(r"[^\w\u4e00-\u9fa5\- ]", "_", collection or "我的文档")[:60]
        dest_dir = os.path.join(self.root, safe_col)
        os.makedirs(dest_dir, exist_ok=True)
        name = os.path.basename(path)
        dest = os.path.join(dest_dir, name)
        if os.path.abspath(dest) != path:
            shutil.copy2(path, dest)
        chunks = []
        step, size = 700, 900
        for i in range(0, len(text), step):
            chunks.append(text[i:i + size])
            if i + size >= len(text):
                break
        with self.lock, self._conn() as c:
            old = c.execute("SELECT id FROM knowledge_doc WHERE path=?", (dest,)).fetchone()
            if old:
                did = old["id"]
                c.execute("DELETE FROM knowledge_chunk WHERE doc_id=?", (did,))
                c.execute("UPDATE knowledge_doc SET collection=?,title=?,size=?,status='ready',chars=?,indexed_at=? WHERE id=?",
                          (collection, name, os.path.getsize(dest), len(text), iso_bj(), did))
            else:
                cur = c.execute("INSERT INTO knowledge_doc(collection,title,path,size,status,chars,indexed_at,created_at) VALUES(?,?,?,?,?,?,?,?)",
                                (collection, name, dest, os.path.getsize(dest), "ready", len(text), iso_bj(), iso_bj()))
                did = cur.lastrowid
            for i, ch in enumerate(chunks):
                c.execute("INSERT INTO knowledge_chunk(doc_id,idx,page,text) VALUES(?,?,?,?)", (did, i, 0, ch))
            c.commit()
        return {"ok": True, "id": did, "title": name, "chars": len(text), "chunks": len(chunks)}

    def delete_doc(self, did: int) -> dict:
        with self._conn() as c:
            row = c.execute("SELECT path FROM knowledge_doc WHERE id=?", (did,)).fetchone()
            c.execute("DELETE FROM knowledge_chunk WHERE doc_id=?", (did,))
            c.execute("DELETE FROM knowledge_doc WHERE id=?", (did,))
            c.commit()
        if row:
            try:
                os.remove(row[0])
            except OSError:
                pass
        return {"ok": True}

    def search(self, q: str, limit: int = 8) -> list[dict]:
        q = str(q or "").strip()
        if not q:
            return []
        limit = max(1, min(30, limit))
        like = "%" + q + "%"
        with self._conn() as c:
            rows = c.execute("SELECT k.id,k.doc_id,k.idx,k.page,k.text,d.title,d.path,d.collection "
                             "FROM knowledge_chunk k JOIN knowledge_doc d ON d.id=k.doc_id "
                             "WHERE k.text LIKE ? ORDER BY k.id DESC LIMIT ?", (like, limit)).fetchall()
            # 自然语言问题通常不是文档里的连续原文：整句没命中时拆成关键词再检索
            if len(rows) < limit and len(q) >= 4:
                rows = self._search_terms(c, q, limit)
        return [self._hit(r, q) for r in rows]

    @staticmethod
    def _terms(q: str) -> list[str]:
        q = re.sub(r"[，。！？、；：,.!?;:（）()\[\]【】“”‘’\"'《》<>]", " ", q.lower())
        for w in ("怎么", "什么", "如何", "为什么", "请问", "一下", "哪些", "是否",
                  "可以", "能否", "帮我", "总结", "介绍", "说明", "这份", "这个"):
            q = q.replace(w, " ")
        terms = []
        for part in re.findall(r"[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}", q):
            if re.match(r"^[a-z0-9_]+$", part):
                terms.append(part)
                continue
            # 中文按 2~4 字滑窗，长词优先；只取少量，避免常见双字词淹没结果
            for n in (4, 3, 2):
                for i in range(0, len(part) - n + 1):
                    t = part[i:i + n]
                    if t not in terms:
                        terms.append(t)
                if len(terms) >= 24:
                    break
        return terms[:24]

    def _search_terms(self, c, q: str, limit: int):
        hits = {}
        for term in self._terms(q):
            rows = c.execute("SELECT k.id,k.doc_id,k.idx,k.page,k.text,d.title,d.path,d.collection "
                             "FROM knowledge_chunk k JOIN knowledge_doc d ON d.id=k.doc_id "
                             "WHERE k.text LIKE ? ORDER BY k.id DESC LIMIT 20",
                             ("%" + term + "%",)).fetchall()
            for r in rows:
                item = hits.get(r["id"])
                if item is None:
                    item = dict(r)
                    item["_score"] = 0
                    hits[r["id"]] = item
                item["_score"] += 1
        ordered = sorted(hits.values(), key=lambda x: (-x["_score"], -x["id"]))
        return ordered[:limit]

    @staticmethod
    def _hit(r, q: str) -> dict:
        t = r["text"]
        pos = t.lower().find(q.lower())
        term = q
        if pos < 0:
            # 关键词检索命中时，摘要定位到命中的词附近
            for m in re.finditer(r"[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}", q.lower()):
                term = m.group(0)
                pos = t.lower().find(term)
                if pos >= 0:
                    break
        start = max(0, pos - 80) if pos >= 0 else 0
        return {"doc_id": r["doc_id"], "title": r["title"], "path": r["path"],
                "collection": r["collection"], "page": r["page"],
                "snippet": t[start:start + 260]}

    def ask(self, question: str, top_k: int = 5) -> dict:
        hits = self.search(question, limit=top_k)
        if not hits:
            return {"ok": False, "message": "本地知识库没有检索到相关内容，请先导入文档或换关键词"}
        if not self.analyzer:
            return {"ok": True, "local_only": True, "answer": "未配置 AI，先给出本地检索到的片段；可点开出处查看原文。", "sources": hits}
        ctx = "\n\n".join("[%d] %s：%s" % (i + 1, h["title"], h["snippet"]) for i, h in enumerate(hits))
        ai = self.analyzer.summarize(
            "你是本地知识库助手。只根据给出的资料回答，资料不足时明确说没有找到；回答末尾列出引用编号。",
            "问题：%s\n\n资料：\n%s" % (question, ctx), max_tokens=1400)
        if not ai.get("ok"):
            return {"ok": True, "local_only": True, "answer": "AI 暂时不可用（%s），先给出本地检索到的片段。" % (ai.get("reason") or "调用失败"), "sources": hits}
        return {"ok": True, "answer": ai.get("text") or "", "sources": hits}


# ---------------- 游戏库 ----------------

def _safe_zip_member(name: str) -> bool:
    n = str(name or "").replace("/", "\\")
    return n and not n.startswith("\\") and ".." not in n.split("\\") and ":" not in n


class GameStore:
    def __init__(self, db, data_dir: str, logger=None):
        self.db = db
        self.data_dir = data_dir
        self.root = os.path.join(data_dir, "games")
        os.makedirs(self.root, exist_ok=True)
        self.procs = {}
        self.lock = threading.Lock()

    def _steam_roots(self) -> list[str]:
        out = []
        try:
            import winreg
            for hive, key in ((winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam"),
                              (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam"),
                              (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam")):
                try:
                    with winreg.OpenKey(hive, key) as k:
                        for name in ("SteamPath", "InstallPath"):
                            try:
                                p = winreg.QueryValueEx(k, name)[0]
                                if p and p not in out:
                                    out.append(p)
                            except OSError:
                                pass
                except OSError:
                    pass
        except Exception:
            pass
        for p in (r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam",
                  os.path.expandvars(r"%ProgramFiles(x86)%\Steam"), os.path.expandvars(r"%ProgramFiles%\Steam")):
            if p and os.path.isdir(p) and p not in out:
                out.append(p)
        return out

    @staticmethod
    def _vdf_value(text: str, key: str) -> str:
        m = re.search(r'"%s"\s+"([^"]*)"' % re.escape(key), text, re.I)
        return m.group(1) if m else ""

    def scan_steam(self) -> dict:
        roots = self._steam_roots()
        libs = []
        for root in roots:
            if root not in libs:
                libs.append(root)
            vdf = os.path.join(root, "steamapps", "libraryfolders.vdf")
            if not os.path.isfile(vdf):
                vdf = os.path.join(root, "config", "libraryfolders.vdf")
            if os.path.isfile(vdf):
                try:
                    with open(vdf, "r", encoding="utf-8", errors="ignore") as f:
                        txt = f.read()
                    for p in re.findall(r'"path"\s+"([^"]+)"', txt, re.I):
                        p = p.replace("\\\\", "\\")
                        if p and p not in libs:
                            libs.append(p)
                except Exception:
                    pass
        added, updated = 0, 0
        for lib in libs:
            sa = os.path.join(lib, "steamapps")
            if not os.path.isdir(sa):
                continue
            for fn in os.listdir(sa):
                if not (fn.lower().startswith("appmanifest_") and fn.lower().endswith(".acf")):
                    continue
                try:
                    with open(os.path.join(sa, fn), "r", encoding="utf-8", errors="ignore") as f:
                        txt = f.read()
                except Exception:
                    continue
                appid = self._vdf_value(txt, "appid") or fn[12:-4]
                name = self._vdf_value(txt, "name")
                installdir = self._vdf_value(txt, "installdir")
                if not name or not appid:
                    continue
                try:
                    size = int(self._vdf_value(txt, "SizeOnDisk") or 0)
                except ValueError:
                    size = 0
                path = os.path.join(sa, "common", installdir)
                old = self.db.one("SELECT id FROM games WHERE appid=? AND platform='steam'", (appid,))
                if old:
                    with self.db.conn() as c:
                        c.execute("UPDATE games SET name=?,install_path=? WHERE id=?", (name, path, old["id"]))
                        c.commit()
                    updated += 1
                else:
                    with self.db.conn() as c:
                        c.execute("INSERT INTO games(name,appid,platform,install_path,exe_path,cover_path,save_paths_json,mod_paths_json,hidden,created_at,total_seconds,save_keep) "
                                  "VALUES(?,?,?,?,?,?,?,?,0,?,0,5)",
                                  (name, appid, "steam", path, "", "", "[]", "[]", iso_bj()))
                        c.commit()
                    added += 1
        return {"ok": True, "roots": roots, "libraries": libs, "added": added, "updated": updated}

    def _end_session(self, gid: int, estimated: bool = False):
        with self.db.conn() as c:
            row = c.execute("SELECT id,started_at FROM game_sessions WHERE game_id=? AND ended_at IS NULL ORDER BY id DESC LIMIT 1", (gid,)).fetchone()
            if not row:
                return
            try:
                st = datetime.fromisoformat(row["started_at"])
                sec = max(0, int((now_bj() - st).total_seconds()))
            except Exception:
                sec = 0
            c.execute("UPDATE game_sessions SET ended_at=?,seconds=?,estimated=? WHERE id=?",
                      (iso_bj(), sec, 1 if estimated else 0, row["id"]))
            c.execute("UPDATE games SET total_seconds=total_seconds+?,last_played_at=? WHERE id=?",
                      (sec, row["started_at"], gid))
            c.commit()

    def list_games(self) -> dict:
        # 清理上次异常退出留下的开放会话
        rows = self.db.rows("SELECT id,game_id,started_at FROM game_sessions WHERE ended_at IS NULL")
        for r in rows:
            if r["id"] not in self.procs:
                self._end_session(r["game_id"], estimated=True)
        games = self.db.rows("SELECT * FROM games WHERE hidden=0 ORDER BY last_played_at IS NULL,last_played_at DESC,id")
        week = (now_bj() - timedelta(days=7)).isoformat()
        for g in games:
            g["save_paths"] = json.loads(g.get("save_paths_json") or "[]")
            g["mod_paths"] = json.loads(g.get("mod_paths_json") or "[]")
            g["saves"] = self.db.rows("SELECT id,file_path,size,sha256,note,created_at FROM game_saves WHERE game_id=? ORDER BY id DESC LIMIT 10", (g["id"],))
            g["screenshot_count"] = self.db.one("SELECT COUNT(*) AS n FROM game_screenshots WHERE game_id=?", (g["id"],))["n"]
            g["week_seconds"] = self.db.one("SELECT COALESCE(SUM(seconds),0) AS n FROM game_sessions WHERE game_id=? AND started_at>=?", (g["id"], week))["n"]
            g["last_save"] = g["saves"][0]["created_at"] if g["saves"] else ""
        return {"ok": True, "games": games, "steam_roots": self._steam_roots()}

    def add_game(self, d: dict) -> dict:
        name = str(d.get("name") or "").strip()
        exe = str(d.get("exe_path") or "").strip()
        if not name:
            return {"ok": False, "message": "游戏名不能为空"}
        if exe and not os.path.isfile(exe):
            return {"ok": False, "message": "exe 路径不存在"}
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO games(name,appid,platform,install_path,exe_path,cover_path,save_paths_json,mod_paths_json,hidden,created_at,total_seconds,save_keep) "
                            "VALUES(?,?,?,?,?,?,?,?,0,?,0,5)",
                            (name[:200], str(d.get("appid") or ""), "local",
                             str(d.get("install_path") or ""), exe, str(d.get("cover_path") or ""),
                             json.dumps(d.get("save_paths") or [], ensure_ascii=False),
                             json.dumps(d.get("mod_paths") or [], ensure_ascii=False), iso_bj()))
            c.commit()
            return {"ok": True, "id": cur.lastrowid}

    def update_game(self, gid: int, d: dict) -> dict:
        row = self.db.one("SELECT * FROM games WHERE id=?", (gid,))
        if not row:
            return {"ok": False, "message": "游戏不存在"}
        sets, vals = [], []
        for k in ("name", "exe_path", "install_path", "cover_path", "hidden", "auto_backup", "save_keep"):
            if k in d:
                sets.append(k + "=?")
                vals.append(d[k])
        if "save_paths" in d:
            sets.append("save_paths_json=?")
            vals.append(json.dumps(d.get("save_paths") or [], ensure_ascii=False))
        if "mod_paths" in d:
            sets.append("mod_paths_json=?")
            vals.append(json.dumps(d.get("mod_paths") or [], ensure_ascii=False))
        if not sets:
            return {"ok": False, "message": "没有可更新字段"}
        vals.append(gid)
        with self.db.conn() as c:
            c.execute("UPDATE games SET " + ",".join(sets) + " WHERE id=?", vals)
            c.commit()
        return {"ok": True}

    def delete_game(self, gid: int) -> dict:
        with self.db.conn() as c:
            c.execute("UPDATE games SET hidden=1 WHERE id=?", (gid,))
            c.commit()
        return {"ok": True, "message": "已从列表隐藏，未删除游戏与存档文件"}

    def open_path(self, gid: int, mode: str = "install") -> dict:
        g = self.db.one("SELECT * FROM games WHERE id=?", (gid,))
        if not g:
            return {"ok": False, "message": "游戏不存在"}
        target = str(g.get("install_path") or "") if mode == "install" else ""
        if mode == "save":
            paths = json.loads(g.get("save_paths_json") or "[]")
            target = str(paths[0]) if paths else ""
        if not target or not os.path.exists(target):
            return {"ok": False, "message": "路径不存在"}
        try:
            os.startfile(target)
            return {"ok": True, "path": target}
        except Exception as e:
            return {"ok": False, "message": str(e)}

    def launch(self, gid: int) -> dict:
        g = self.db.one("SELECT * FROM games WHERE id=?", (gid,))
        if not g:
            return {"ok": False, "message": "游戏不存在"}
        exe = g.get("exe_path") or ""
        if not exe or not os.path.isfile(exe):
            return {"ok": False, "message": "未配置可执行文件或路径不存在，请先编辑游戏"}
        if g.get("auto_backup") and g.get("save_paths_json") not in ("", "[]"):
            self.backup_save(gid, "启动前自动备份")
        started = iso_bj()
        try:
            proc = subprocess.Popen([exe], cwd=os.path.dirname(exe) or None)
        except Exception as e:
            return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO game_sessions(game_id,started_at,ended_at,seconds,estimated) VALUES(?,?,'',0,0)",
                            (gid, started))
            c.commit()
            sid = cur.lastrowid
        self.procs[sid] = proc

        def wait():
            try:
                proc.wait()
            finally:
                self._end_session(gid, estimated=False)
                self.procs.pop(sid, None)
        threading.Thread(target=wait, daemon=True).start()
        return {"ok": True, "session_id": sid, "pid": proc.pid, "started_at": started}

    def backup_save(self, gid: int, note: str = "") -> dict:
        g = self.db.one("SELECT * FROM games WHERE id=?", (gid,))
        if not g:
            return {"ok": False, "message": "游戏不存在"}
        paths = json.loads(g.get("save_paths_json") or "[]")
        if not paths:
            return {"ok": False, "message": "请先在编辑里配置存档目录或文件"}
        ts = datetime.now().strftime("%Y%m%d-%H%M%S")
        outdir = os.path.join(self.root, str(gid), "saves")
        os.makedirs(outdir, exist_ok=True)
        zpath = os.path.join(outdir, ts + ".zip")
        manifest = []
        file_count = 0
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
            for i, p in enumerate(paths):
                p = os.path.abspath(str(p))
                if not os.path.exists(p):
                    continue
                arc = "save%d" % i
                if os.path.isdir(p):
                    for base, dirs, files in os.walk(p):
                        for fn in files:
                            full = os.path.join(base, fn)
                            rel = os.path.relpath(full, p)
                            z.write(full, arc + "/" + rel)
                            file_count += 1
                    manifest.append({"index": i, "source": p, "is_dir": True})
                else:
                    z.write(p, arc + "/" + os.path.basename(p))
                    file_count += 1
                    manifest.append({"index": i, "source": p, "is_dir": False})
            z.writestr("golddesk_manifest.json", json.dumps(manifest, ensure_ascii=False))
        if not file_count:
            try:
                os.remove(zpath)
            except OSError:
                pass
            return {"ok": False, "message": "存档路径下没有可备份的文件"}
        h = hashlib.sha256()
        with open(zpath, "rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                h.update(chunk)
        sha = h.hexdigest()
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO game_saves(game_id,file_path,size,sha256,note,created_at) VALUES(?,?,?,?,?,?)",
                            (gid, zpath, os.path.getsize(zpath), sha, str(note or "")[:200], iso_bj()))
            c.commit()
            sid = cur.lastrowid
        keep = max(1, min(20, int(g.get("save_keep") or 5)))
        rows = self.db.rows("SELECT id,file_path FROM game_saves WHERE game_id=? ORDER BY id DESC", (gid,))
        for r in rows[keep:]:
            try:
                os.remove(r["file_path"])
            except OSError:
                pass
            with self.db.conn() as c:
                c.execute("DELETE FROM game_saves WHERE id=?", (r["id"],))
                c.commit()
        return {"ok": True, "id": sid, "path": zpath, "size": os.path.getsize(zpath), "sha256": sha}

    def restore_save(self, gid: int, save_id: int, confirm: bool = False) -> dict:
        if not confirm:
            return {"ok": False, "message": "恢复存档会覆盖当前存档，请确认"}
        g = self.db.one("SELECT * FROM games WHERE id=?", (gid,))
        s = self.db.one("SELECT * FROM game_saves WHERE id=? AND game_id=?", (save_id, gid))
        if not g or not s:
            return {"ok": False, "message": "游戏或存档备份不存在"}
        zpath = s["file_path"]
        if not os.path.isfile(zpath):
            return {"ok": False, "message": "备份文件不存在"}
        try:
            with zipfile.ZipFile(zpath) as z:
                manifest = json.loads(z.read("golddesk_manifest.json").decode("utf-8"))
                for n in z.namelist():
                    if not _safe_zip_member(n):
                        return {"ok": False, "message": "备份包含不安全路径，已拒绝恢复"}
        except Exception as e:
            return {"ok": False, "message": "备份校验失败：%s" % e}
        tmpzip = zpath + ".restoring.tmp"
        try:
            shutil.copy2(zpath, tmpzip)
        except OSError as e:
            return {"ok": False, "message": "无法读取备份文件：%s" % e}
        pre = self.backup_save(gid, "恢复前自动备份")
        if not pre.get("ok"):
            try:
                os.remove(tmpzip)
            except OSError:
                pass
            return {"ok": False, "message": "恢复前备份失败，未覆盖当前存档"}
        try:
            with zipfile.ZipFile(tmpzip) as z:
                for item in manifest:
                    idx = item.get("index")
                    src = os.path.abspath(item.get("source") or "")
                    if not src:
                        continue
                    if item.get("is_dir"):
                        os.makedirs(src, exist_ok=True)
                        prefix = "save%d/" % idx
                        for n in z.namelist():
                            if not n.startswith(prefix) or n == prefix:
                                continue
                            rel = n[len(prefix):]
                            if not rel or not _safe_zip_member(rel):
                                continue
                            dst = os.path.abspath(os.path.join(src, rel))
                            if not dst.startswith(src + os.sep):
                                continue
                            os.makedirs(os.path.dirname(dst), exist_ok=True)
                            with z.open(n) as fr, open(dst, "wb") as fw:
                                shutil.copyfileobj(fr, fw)
                    else:
                        os.makedirs(os.path.dirname(src), exist_ok=True)
                        with z.open("save%d/%s" % (idx, os.path.basename(src))) as fr, open(src, "wb") as fw:
                            shutil.copyfileobj(fr, fw)
        except Exception as e:
            return {"ok": False, "message": "恢复失败：%s（恢复前备份在 %s）" % (e, pre.get("path"))}
        finally:
            try:
                os.remove(tmpzip)
            except OSError:
                pass
        return {"ok": True, "pre_backup": pre.get("path")}

    def import_screenshots(self, gid: int, folder: str) -> dict:
        if not folder or not os.path.isdir(folder):
            return {"ok": False, "message": "截图目录不存在"}
        exts = (".png", ".jpg", ".jpeg", ".bmp", ".webp")
        thumbs = os.path.join(self.root, str(gid), "thumbs")
        os.makedirs(thumbs, exist_ok=True)
        added = 0
        for fn in os.listdir(folder):
            if not fn.lower().endswith(exts):
                continue
            path = os.path.abspath(os.path.join(folder, fn))
            if self.db.one("SELECT id FROM game_screenshots WHERE game_id=? AND path=?", (gid, path)):
                continue
            thumb = os.path.join(thumbs, hashlib.md5(path.encode("utf-8")).hexdigest() + ".jpg")
            try:
                from PIL import Image
                with Image.open(path) as im:
                    im.thumbnail((420, 240))
                    im.convert("RGB").save(thumb, "JPEG", quality=82)
            except Exception:
                thumb = ""
            with self.db.conn() as c:
                c.execute("INSERT INTO game_screenshots(game_id,path,thumb_path,tags,favorite,created_at) VALUES(?,?,?,?,0,?)",
                          (gid, path, thumb, "", iso_bj()))
                c.commit()
            added += 1
        return {"ok": True, "added": added}

    def screenshots(self, gid: int = 0) -> list[dict]:
        if gid:
            return self.db.rows("SELECT * FROM game_screenshots WHERE game_id=? ORDER BY favorite DESC,id DESC", (gid,))
        return self.db.rows("SELECT * FROM game_screenshots ORDER BY favorite DESC,id DESC LIMIT 300")

    def toggle_favorite(self, sid: int, fav: bool) -> dict:
        with self.db.conn() as c:
            c.execute("UPDATE game_screenshots SET favorite=? WHERE id=?", (bool(fav), sid))
            c.commit()
        return {"ok": True}

    def open_screenshot(self, sid: int) -> dict:
        row = self.db.one("SELECT path FROM game_screenshots WHERE id=?", (sid,))
        path = str(row.get("path") or "") if row else ""
        if not path or not os.path.isfile(path):
            return {"ok": False, "message": "截图文件不存在"}
        if os.name != "nt":
            return {"ok": False, "message": "仅 Windows 支持直接打开截图"}
        try:
            os.startfile(path)
            return {"ok": True, "path": path}
        except Exception as e:
            return {"ok": False, "message": str(e)}


# ---------------- AI 会话 ----------------

class AssistantStore:
    def __init__(self, db, analyzer, knowledge: KnowledgeStore):
        self.db = db
        self.analyzer = analyzer
        self.knowledge = knowledge

    def list_conversations(self) -> list[dict]:
        return self.db.rows("SELECT c.*,(SELECT COUNT(*) FROM ai_message m WHERE m.conversation_id=c.id) AS n "
                            "FROM ai_conversation c ORDER BY updated_at DESC,id DESC LIMIT 60")

    def messages(self, cid: int) -> list[dict]:
        return self.db.rows("SELECT * FROM ai_message WHERE conversation_id=? ORDER BY id", (cid,))

    def new_conversation(self, title: str = "新对话") -> dict:
        with self.db.conn() as c:
            cur = c.execute("INSERT INTO ai_conversation(title,created_at,updated_at) VALUES(?,?,?)",
                            (str(title or "新对话")[:80], iso_bj(), iso_bj()))
            c.commit()
            return {"ok": True, "id": cur.lastrowid}

    def delete_conversation(self, cid: int) -> dict:
        with self.db.conn() as c:
            c.execute("DELETE FROM ai_message WHERE conversation_id=?", (cid,))
            c.execute("DELETE FROM ai_conversation WHERE id=?", (cid,))
            c.commit()
        return {"ok": True}

    def chat(self, cid: int, text: str, context: dict | None = None) -> dict:
        if not self.analyzer:
            return {"ok": False, "message": "AI 服务未初始化"}
        text = str(text or "").strip()
        if not text:
            return {"ok": False, "message": "消息不能为空"}
        ctx = context or {}
        if not cid:
            cid = self.new_conversation(text[:20])["id"]
        rows = self.messages(cid)
        history = "\n".join(("用户：" if m["role"] == "user" else "助手：") + m["content"] for m in rows[-8:])
        extra = []
        if ctx.get("clipboard"):
            extra.append("剪贴板内容：\n" + str(ctx.get("clipboard"))[:4000])
        if ctx.get("todos"):
            extra.append("今日待办：\n" + json.dumps(ctx.get("todos"), ensure_ascii=False)[:3000])
        sources = []
        if ctx.get("knowledge"):
            hits = self.knowledge.search(text, 5)
            if hits:
                sources = hits
                extra.append("本地知识库检索：\n" + "\n".join("[%s] %s" % (h["title"], h["snippet"]) for h in hits))
        if ctx.get("page"):
            extra.append("当前页面：" + str(ctx.get("page"))[:200])
            if ctx.get("page_text"):
                extra.append("当前页面可见内容：\n" + str(ctx.get("page_text"))[:2000])
        system = ("你是本机「日常小助手」的 AI 助手。回答要简洁、可执行。"
                  "只使用提供的上下文与常识，不编造行情数字；缺少数据时说暂无数据。"
                  "涉及发邮件、删除文件、批量改名、修改配置时，只给建议，不声称已经执行。")
        user = text
        if history:
            user = "已有对话：\n%s\n\n本轮用户：%s" % (history, text)
        if extra:
            user += "\n\n可用上下文：\n" + "\n\n".join(extra)
        ai = self.analyzer.summarize(system, user, max_tokens=1600)
        if not ai.get("ok"):
            return ai
        ts = iso_bj()
        with self.db.conn() as c:
            c.execute("INSERT INTO ai_message(conversation_id,role,content,sources_json,created_at) VALUES(?,?,?,?,?)",
                      (cid, "user", text, "[]", ts))
            c.execute("INSERT INTO ai_message(conversation_id,role,content,sources_json,created_at) VALUES(?,?,?,?,?)",
                      (cid, "assistant", ai.get("text") or "", json.dumps(sources, ensure_ascii=False), iso_bj()))
            c.execute("UPDATE ai_conversation SET updated_at=? WHERE id=?", (iso_bj(), cid))
            c.commit()
        return {"ok": True, "conversation_id": cid, "answer": ai.get("text") or "",
                "sources": sources, "usage": ai.get("usage") or {}}


# ---------------- 截图 / 文件 / 邮件 / 会议 ----------------

def capture_screen(data_dir: str, mode: str = "full") -> dict:
    try:
        from PIL import ImageGrab
    except Exception:
        return {"ok": False, "message": "未安装 Pillow，无法截图"}
    try:
        img = ImageGrab.grab(all_screens=True)
    except Exception as e:
        return {"ok": False, "message": "截图失败：%s" % e}
    outdir = os.path.join(data_dir, "captures")
    os.makedirs(outdir, exist_ok=True)
    path = os.path.join(outdir, datetime.now().strftime("%Y%m%d-%H%M%S-%f") + ".png")
    img.save(path, "PNG")
    return {"ok": True, "path": path, "width": img.width, "height": img.height,
            "message": "已截取全屏；区域截图请使用系统截图工具后导入"}


def ocr_image(path: str) -> dict:
    # 不伪装能力：没有系统 OCR 桥时明确返回不可用
    return {"ok": False, "message": "当前版本未接入 Windows OCR 桥；可复制图片路径到工具中心使用联网 OCR（需手动确认上传）。"}


def file_preview_rename(folder: str, prefix: str = "", suffix: str = "", start: int = 1,
                        ext: str = "", use_date: bool = False) -> dict:
    folder = os.path.abspath(str(folder or ""))
    if not _safe_user_dir(folder):
        return {"ok": False, "message": "不允许对系统目录执行批量操作"}
    if not os.path.isdir(folder):
        return {"ok": False, "message": "目录不存在"}
    items = []
    for fn in sorted(os.listdir(folder)):
        p = os.path.join(folder, fn)
        if not os.path.isfile(p):
            continue
        if ext and not fn.lower().endswith(ext.lower()):
            continue
        stem, e = os.path.splitext(fn)
        base = (datetime.now().strftime("%Y%m%d") + "-" if use_date else "") + prefix + str(start + len(items)) + suffix
        items.append({"old": fn, "new": base + e, "path": p})
    return {"ok": True, "items": items[:500], "count": len(items)}


def _safe_user_dir(path: str) -> bool:
    p = os.path.abspath(path)
    low = p.lower().rstrip("\\")
    if low in ("c:\\", "c:\\windows", "c:\\program files", "c:\\program files (x86)"):
        return False
    if low.startswith("c:\\windows\\") or low.startswith("c:\\program files"):
        return False
    home = os.path.abspath(os.path.expanduser("~")).lower().rstrip("\\")
    if low == home:
        return False
    return True


def file_execute_rename(items: list[dict]) -> dict:
    done = []
    for it in items:
        old = os.path.abspath(str(it.get("path") or ""))
        name = os.path.basename(str(it.get("new") or ""))
        if not name or name in (".", ".."):
            continue
        new = os.path.join(os.path.dirname(old), name)
        if new == old:
            continue
        if not os.path.isfile(old) or not _safe_user_dir(os.path.dirname(old)):
            continue
        if os.path.exists(new):
            stem, ext = os.path.splitext(new)
            i = 1
            while os.path.exists("%s-%d%s" % (stem, i, ext)):
                i += 1
            new = "%s-%d%s" % (stem, i, ext)
        try:
            os.rename(old, new)
            done.append({"old": old, "new": new})
        except OSError:
            pass
    return {"ok": bool(done), "done": done, "message": "已重命名 %d 个文件" % len(done)}


def save_mail_draft(db, d: dict) -> dict:
    ts = iso_bj()
    with db.conn() as c:
        if d.get("id"):
            c.execute("UPDATE mail_draft SET subject=?,body=?,to_addr=?,cc_addr=?,status=?,updated_at=? WHERE id=?",
                      (str(d.get("subject") or ""), str(d.get("body") or ""), str(d.get("to_addr") or ""),
                       str(d.get("cc_addr") or ""), str(d.get("status") or "draft"), ts, d["id"]))
            c.commit()
            return {"ok": True, "id": d["id"]}
        cur = c.execute("INSERT INTO mail_draft(subject,body,to_addr,cc_addr,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                        (str(d.get("subject") or ""), str(d.get("body") or ""), str(d.get("to_addr") or ""),
                         str(d.get("cc_addr") or ""), "draft", ts, ts))
        c.commit()
        return {"ok": True, "id": cur.lastrowid}


def list_mail_drafts(db) -> list[dict]:
    return db.rows("SELECT * FROM mail_draft ORDER BY updated_at DESC LIMIT 80")


def send_mail(mailer, d: dict) -> dict:
    if not mailer:
        return {"ok": False, "message": "邮件服务未初始化"}
    to = str(d.get("to_addr") or "").strip()
    subject = str(d.get("subject") or "").strip()
    body = str(d.get("body") or "")
    if not to or not subject:
        return {"ok": False, "message": "收件人与主题不能为空"}
    s = mailer._settings()
    s["to"] = [x.strip() for x in to.replace(";", ",").split(",") if x.strip()]
    s["cc"] = [x.strip() for x in str(d.get("cc_addr") or "").split(",") if x.strip()]
    return mailer._deliver(subject, body, "", s, report_id=None, kind="mail_assistant",
                           report_meta={"report_type": "mail_assistant", "report_date": date.today().isoformat()})


def list_meetings(db) -> list[dict]:
    return db.rows("SELECT id,title,audio_path,transcript,summary,todos_json,created_at,updated_at FROM meeting_record ORDER BY id DESC LIMIT 60")


def save_meeting(db, d: dict) -> dict:
    ts = iso_bj()
    with db.conn() as c:
        cur = c.execute("INSERT INTO meeting_record(title,audio_path,transcript,summary,todos_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                        (str(d.get("title") or "会议记录")[:200], str(d.get("audio_path") or ""),
                         str(d.get("transcript") or ""), str(d.get("summary") or ""),
                         json.dumps(d.get("todos") or [], ensure_ascii=False), ts, ts))
        c.commit()
        return {"ok": True, "id": cur.lastrowid}


def transcribe_local(whisper_exe: str, model: str, audio: str, out_dir: str) -> dict:
    exe = str(whisper_exe or "").strip()
    model = str(model or "").strip()
    audio = str(audio or "").strip()
    if not exe or not os.path.isfile(exe):
        return {"ok": False, "message": "请先在设置中配置本地 whisper-cli.exe 路径"}
    if not model or not os.path.isfile(model):
        return {"ok": False, "message": "请先在设置中配置 whisper 模型文件"}
    if not audio or not os.path.isfile(audio):
        return {"ok": False, "message": "音频文件不存在"}
    os.makedirs(out_dir, exist_ok=True)
    cmd = [exe, "-m", model, "-f", audio, "-otxt", "-of", os.path.join(out_dir, "transcript")]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    except Exception as e:
        return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}
    txt = os.path.join(out_dir, "transcript.txt")
    if r.returncode != 0 or not os.path.isfile(txt):
        return {"ok": False, "message": (r.stderr or r.stdout or "转写失败")[:500]}
    with open(txt, "r", encoding="utf-8", errors="ignore") as f:
        return {"ok": True, "text": f.read(), "path": txt}
