# -*- coding: utf-8 -*-
"""局域网多端同步与邮件防重。

设计要点：
- 每台日常小助手在本机 127.0.0.1 提供管理接口，另起一个 P2P 端口供局域网节点互访；
- 设备发现走 UDP 广播，配对走一次性 6 位配对码，配对成功后用共享密钥做 HMAC 签名；
- 同一发件人 + 同一批收件人 + 同一封业务邮件只允许一个实例发送，发送结果写入本端账本并广播；
- 首期同步内容：邮件发送账本；每日文档随账本同步留待后续扩展。
"""
from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .util import iso_bj

DISCOVERY_PORT = 45870
P2P_PORT_BASE = 45871
PAIR_TTL = 300
ONLINE_SECONDS = 45
OFFLINE_FAILURES = 2
P2P_SCAN_PORTS = 4
MAX_SCAN_HOSTS = 1024
FULL_SYNC_MAX_BYTES = 512 * 1024 * 1024
FULL_SYNC_SECTIONS = ("news", "articles", "prices", "tasks", "signals",
                      "reports", "history", "logs", "documents")


def _fp(text: str, n: int = 12) -> str:
    return hashlib.sha256((text or "").encode("utf-8", "replace")).hexdigest()[:n]


_PLATFORM_SYNC_LABEL = b"golddesk-platform-cookie-sync-v1"


def _platform_sync_key(secret: str) -> bytes:
    return hmac.new((secret or "").encode("utf-8"), _PLATFORM_SYNC_LABEL,
                    hashlib.sha256).digest()


def _xor_stream(data: bytes, key: bytes, nonce: bytes) -> bytes:
    out = bytearray(len(data))
    pos = 0
    counter = 0
    while pos < len(data):
        block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        n = min(len(block), len(data) - pos)
        for i in range(n):
            out[pos + i] = data[pos + i] ^ block[i]
        pos += n
        counter += 1
    return bytes(out)


def seal_platform_payload(secret: str, payload: dict) -> dict:
    """用配对密钥派生的流密钥加密 Cookie 载荷（不新增第三方依赖）。

    HTTP 本身不是 TLS，因此 Cookie 值必须单独加密；信封带 HMAC-SHA256 校验。
    """
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    key = _platform_sync_key(secret)
    nonce = secrets.token_bytes(16)
    cipher = _xor_stream(raw, key, nonce)
    tag = hmac.new(key, b"tag" + nonce + cipher, hashlib.sha256).hexdigest()
    return {
        "v": 1,
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "data": base64.b64encode(cipher).decode("ascii"),
        "tag": tag,
    }


def open_platform_payload(secret: str, envelope: dict) -> dict:
    """校验并解密 seal_platform_payload 的信封；失败抛 ValueError。"""
    if not isinstance(envelope, dict) or int(envelope.get("v") or 0) != 1:
        raise ValueError("同步包版本不支持")
    try:
        nonce = base64.b64decode(str(envelope.get("nonce") or ""), validate=True)
        cipher = base64.b64decode(str(envelope.get("data") or ""), validate=True)
    except Exception:
        raise ValueError("同步包格式错误")
    if len(nonce) < 16 or not cipher:
        raise ValueError("同步包内容为空")
    key = _platform_sync_key(secret)
    expected = hmac.new(key, b"tag" + nonce + cipher, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, str(envelope.get("tag") or "")):
        raise ValueError("同步包校验失败")
    try:
        obj = json.loads(_xor_stream(cipher, key, nonce).decode("utf-8"))
    except Exception:
        raise ValueError("同步包无法解密")
    if not isinstance(obj, dict):
        raise ValueError("同步包结构错误")
    return obj


def _mask_email(email: str) -> str:
    email = (email or "").strip()
    if not email:
        return "未配置邮箱"
    if "@" not in email:
        return email[:2] + "***"
    name, domain = email.split("@", 1)
    keep = name[:2] if len(name) > 2 else name[:1]
    return "%s***@%s" % (keep, domain)


def _norm_subject(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "").strip()).lower()


def _local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
        finally:
            s.close()
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


def _local_ipv4s() -> list[str]:
    """本机全部可用 IPv4，包含普通网卡和蒲公英等虚拟网卡。"""
    out = []
    try:
        hostname = socket.gethostname()
        for ip in socket.gethostbyname_ex(hostname)[2]:
            if ip and not ip.startswith("127.") and not ip.startswith("169.254."):
                out.append(ip)
    except Exception:
        pass
    try:
        ip = _local_ip()
        if ip and not ip.startswith("127.") and ip not in out:
            out.append(ip)
    except Exception:
        pass
    return out


def _local_subnets() -> list[str]:
    nets = []
    for ip in _local_ipv4s():
        try:
            net = ipaddress.ip_network(ip + "/24", strict=False)
            if str(net) not in nets:
                nets.append(str(net))
        except ValueError:
            pass
    return nets


class _P2PHandler(BaseHTTPRequestHandler):
    service = None

    def log_message(self, fmt, *args):
        return

    def _reply(self, obj: dict, code: int = 200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except OSError:
            pass

    def _send_export(self):
        """把本机热备份 zip 直接流式返回给已配对节点。"""
        result = self.service.build_export()
        if not result.get("ok"):
            return self._reply({"ok": False, "message": result.get("message") or "导出失败"}, 500)
        path = result.get("path") or ""
        size = int(result.get("size") or 0)
        tmpdir = result.get("tmpdir") or ""
        try:
            with open(path, "rb") as f:
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(size))
                self.send_header("Content-Disposition", 'attachment; filename="golddesk-sync.zip"')
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                shutil.copyfileobj(f, self.wfile, 1024 * 1024)
        except (OSError, BrokenPipeError):
            pass
        finally:
            if tmpdir:
                shutil.rmtree(tmpdir, ignore_errors=True)

    def _body(self) -> tuple[bytes, dict]:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        raw = self.rfile.read(max(0, min(n, 8 * 1024 * 1024))) if n else b""
        if not raw:
            return raw, {}
        try:
            obj = json.loads(raw.decode("utf-8", "replace"))
            return raw, obj if isinstance(obj, dict) else {}
        except Exception:
            return raw, {}

    def do_GET(self):
        try:
            path = urllib.parse.urlsplit(self.path).path
            if path == "/p2p/v1/ping":
                svc = self.service
                return self._reply({
                    "ok": True, "gd": "gd_ping", "id": svc.instance_id,
                    "name": svc.device_name(), "p2p_port": svc.p2p_port,
                    "email_masked": svc._mail_info().get("email_masked") or "",
                    "auto_sync": svc.auto_sync, "time": iso_bj(),
                })
            if path == "/p2p/v1/status":
                peer = self.service.verify_request("GET", self.path, b"", self.headers)
                if not peer:
                    return self._reply({"ok": False, "message": "签名校验失败"}, 401)
                return self._reply({"ok": True, **self.service.status_payload()})
            if path == "/p2p/v1/export":
                peer = self.service.verify_request("GET", self.path, b"", self.headers)
                if not peer:
                    return self._reply({"ok": False, "message": "签名校验失败"}, 401)
                return self._send_export()
            return self._reply({"ok": False, "message": "未知接口"}, 404)
        except Exception as e:
            return self._reply({"ok": False, "message": "%s: %s" % (type(e).__name__, e)}, 500)

    def do_POST(self):
        try:
            path = urllib.parse.urlsplit(self.path).path
            raw, body = self._body()
            if path == "/p2p/v1/pair":
                return self._reply(self.service.accept_pair(body, self.client_address[0]))
            peer = self.service.verify_request("POST", self.path, raw, self.headers)
            if not peer:
                return self._reply({"ok": False, "message": "签名校验失败"}, 401)
            if path == "/p2p/v1/mail":
                return self._reply(self.service.handle_proxy_mail(body, peer))
            if path == "/p2p/v1/sent":
                return self._reply(self.service.receive_ledger(body))
            if path == "/p2p/v1/platform/import":
                return self._reply(self.service.receive_platform_package(
                    str(peer.get("secret") or ""), (body or {}).get("package") or {}))
            if path == "/p2p/v1/bundle":
                return self._reply(self.service.handle_bundle(body))
            return self._reply({"ok": False, "message": "未知接口"}, 404)
        except Exception as e:
            return self._reply({"ok": False, "message": "%s: %s" % (type(e).__name__, e)}, 500)


class SyncService:
    def __init__(self, cfg_store, db, logger, main_port: int, data_dir: str | None = None,
                 inst=None):
        self.cfg = cfg_store
        self.db = db
        self.log = logger
        self.inst = inst
        self.instance_id = cfg_store.instance_id
        self.main_port = int(main_port)
        self.data_dir = data_dir or cfg_store.data_dir
        self.peers_path = os.path.join(self.data_dir, "sync_peers.json")
        self.peers: dict[str, dict] = {}
        self.discovered: dict[str, dict] = {}
        self.lock = threading.RLock()
        self.httpd = None
        self._server_thread = None
        self._udp = None
        self._stop = threading.Event()
        self._maintain_thread = None
        self._seen_nonces: dict[str, float] = {}
        self.pair_code = ""
        self.pair_expire = 0.0
        self.pair_attempts = 0
        self.last_sync = ""
        self.last_error = ""
        self.last_full_sync = ""
        self._full_lock = threading.Lock()
        self._platform_lock = threading.Lock()
        self._full_state = {
            "running": False, "phase": "", "message": "", "percent": 0,
            "started_at": "", "finished_at": "", "error": "", "peers": 0,
            "done": 0, "details": [],
        }
        self._export_lock = threading.Lock()
        self.p2p_port = P2P_PORT_BASE + max(0, self.main_port - 8765)
        self.mailer = None
        self._load_peers()
        self.reload_settings(start=True)

    # ---------- 配置 ----------
    def _cfg_sync(self) -> dict:
        sec = self.cfg.get().get("sync") or {}
        return sec if isinstance(sec, dict) else {}

    @property
    def auto_sync(self) -> bool:
        return bool(self._cfg_sync().get("auto_sync"))

    @property
    def mail_dedupe(self) -> bool:
        return bool(self._cfg_sync().get("mail_dedupe", True))

    def device_name(self) -> str:
        nm = str(self._cfg_sync().get("device_name") or "").strip()
        if nm:
            return nm[:40]
        try:
            return socket.gethostname()[:40] or "本机"
        except Exception:
            return "本机"

    def _mail_info(self) -> dict:
        s = self.cfg.get().get("smtp") or {}
        email = str(s.get("user") or "").strip()
        to = [str(x).strip().lower() for x in (s.get("to") or []) if str(x).strip()]
        cc = [str(x).strip().lower() for x in (s.get("cc") or []) if str(x).strip()]
        sender_fp = _fp((str(s.get("host") or "").strip().lower() + "|" + email.lower())) if email else ""
        rcpt_fp = _fp("|".join(sorted(to + cc))) if (to or cc) else ""
        return {"email": email, "email_masked": _mask_email(email),
                "sender_fp": sender_fp, "recipients_fp": rcpt_fp,
                "smtp_configured": bool(s.get("host") and email)}

    def status_payload(self) -> dict:
        mi = self._mail_info()
        return {
            "id": self.instance_id,
            "name": self.device_name(),
            "ip": _local_ip(),
            "p2p_port": self.p2p_port,
            "auto_sync": self.auto_sync,
            "mail_dedupe": bool(self.auto_sync and self.mail_dedupe and mi["smtp_configured"]),
            "email": mi["email"],
            "email_masked": mi["email_masked"],
            "sender_fp": mi["sender_fp"],
            "recipients_fp": mi["recipients_fp"],
            "smtp_configured": mi["smtp_configured"],
            "time": iso_bj(),
        }

    def reload_settings(self, start: bool = False):
        if self.auto_sync:
            if start or not (self._server_thread and self._server_thread.is_alive()):
                self.start()
        elif start:
            pass

    def set_self_settings(self, auto_sync: bool, mail_dedupe: bool) -> dict:
        patch = {"auto_sync": bool(auto_sync), "mail_dedupe": bool(mail_dedupe)}
        self.cfg.update({"sync": patch})
        if auto_sync:
            self.start()
        else:
            self.stop()
        self.db.audit("sync_settings",
                      "本机自动同步=%s，邮件防重=%s" % ("开" if auto_sync else "关",
                                                     "开" if mail_dedupe else "关"))
        return {"ok": True, "status": self.public_status()}

    # ---------- 设备表 ----------
    def _load_peers(self):
        try:
            with open(self.peers_path, "r", encoding="utf-8") as f:
                obj = json.load(f)
            for p in (obj.get("peers") or []):
                if isinstance(p, dict) and p.get("id") and p.get("secret"):
                    p.setdefault("p2p_port", P2P_PORT_BASE)
                    p.setdefault("online", False)
                    p.setdefault("auto_sync", False)
                    p.setdefault("mail_dedupe", False)
                    # 重启后不沿用上次失败轮询的时间，先按离线处理，等第一次握手成功再上线
                    p["last_ok"] = 0.0
                    p["last_check"] = 0.0
                    p["fail_count"] = 0
                    self.peers[str(p["id"])] = p
        except (OSError, ValueError):
            self.peers = {}

    def _save_peers(self):
        with self.lock:
            obj = {"version": 1, "updated_at": iso_bj(),
                   "peers": list(self.peers.values())}
            tmp = self.peers_path + ".tmp"
            try:
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(obj, f, ensure_ascii=False, indent=2)
                try:
                    os.chmod(tmp, 0o600)
                except OSError:
                    pass
                os.replace(tmp, self.peers_path)
            except OSError as e:
                self.log.warning("保存同步设备失败：%s", e)

    def _peer_public(self, p: dict) -> dict:
        return {
            "id": p.get("id"),
            "name": p.get("name") or "未命名设备",
            "ip": p.get("host") or "",
            "p2p_port": int(p.get("p2p_port") or P2P_PORT_BASE),
            "email_masked": p.get("email_masked") or _mask_email(p.get("email") or ""),
            "auto_sync": bool(p.get("auto_sync")),
            "mail_dedupe": bool(p.get("mail_dedupe")),
            "online": self._online(p),
            "last_seen": p.get("last_seen") or "",
            "last_check": p.get("last_check") or "",
            "last_error": p.get("last_error") or "",
            "paired_at": p.get("paired_at") or "",
            "self": False,
        }

    def _online(self, p: dict) -> bool:
        try:
            if int(p.get("fail_count") or 0) >= OFFLINE_FAILURES:
                return False
            return (time.time() - float(p.get("last_ok") or 0)) < ONLINE_SECONDS
        except (TypeError, ValueError):
            return False

    def public_status(self) -> dict:
        mi = self._mail_info()
        me = {
            "id": self.instance_id, "name": self.device_name(), "ip": _local_ip(),
            "p2p_port": self.p2p_port,
            "email_masked": mi["email_masked"],
            "auto_sync": self.auto_sync,
            "mail_dedupe": bool(self.auto_sync and self.mail_dedupe and mi["smtp_configured"]),
            "online": True, "last_seen": iso_bj(), "self": True,
            "smtp_configured": mi["smtp_configured"],
        }
        with self.lock:
            peers = [self._peer_public(p) for p in self.peers.values()]
        peers.sort(key=lambda x: (not x.get("online"), x.get("name") or ""))
        online = sum(1 for p in peers if p.get("online"))
        discovered = self._discovered_public()
        return {
            "ok": True, "device_name": self.device_name(), "instance_id": self.instance_id,
            "local_ip": _local_ip(), "p2p_port": self.p2p_port,
            "auto_sync": self.auto_sync, "mail_dedupe": self.mail_dedupe,
            "smtp_configured": mi["smtp_configured"],
            "email_masked": mi["email_masked"],
            "online_count": online, "last_sync": self.last_sync, "last_error": self.last_error,
            "last_full_sync": self.last_full_sync, "full_sync": self.full_snapshot(),
            "pair_code": self.pair_code if time.time() < self.pair_expire else "",
            "rows": [me] + peers, "discovered": discovered,
        }

    def _discovered_public(self) -> list[dict]:
        out = []
        now = time.time()
        with self.lock:
            for d in self.discovered.values():
                if now - float(d.get("seen") or 0) > 60:
                    continue
                if d.get("id") in self.peers:
                    continue
                out.append({k: d.get(k) for k in
                            ("id", "name", "ip", "p2p_port", "email_masked", "source")})
        out.sort(key=lambda x: (x.get("name") or "", x.get("ip") or ""))
        return out

    def _probe_ping(self, host: str, port: int) -> dict | None:
        """未配对设备只读探测：不携带密钥，只取公开的配对信息。"""
        conn = None
        try:
            conn = http.client.HTTPConnection(host, int(port), timeout=0.3)
            conn.request("GET", "/p2p/v1/ping", headers={"Connection": "close"})
            resp = conn.getresponse()
            if resp.status != 200:
                return None
            obj = json.loads(resp.read(4096).decode("utf-8", "replace"))
        except Exception:
            return None
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
        if not isinstance(obj, dict) or not obj.get("ok") or obj.get("gd") != "gd_ping":
            return None
        pid = str(obj.get("id") or "")
        if not pid or pid == self.instance_id:
            return None
        return {"id": pid, "name": str(obj.get("name") or "未命名设备")[:40],
                "ip": host, "p2p_port": int(obj.get("p2p_port") or port),
                "email_masked": str(obj.get("email_masked") or "")}

    def discover(self, subnets="") -> dict:
        if not self.auto_sync:
            return {"ok": False, "message": "请先打开本机的自动同步，再搜索设备"}
        self._broadcast()
        scan = self._scan_subnets(subnets)
        return {"ok": True, "discovered": self._discovered_public(), "scan": scan}

    def _scan_subnets(self, subnets="") -> dict:
        """扫描本机各网卡所在 /24；蒲公英等虚拟网卡会自动包含。
        subnets 可额外传入逗号分隔的网段，例如 10.168.1.0/24。"""
        nets = list(_local_subnets())
        for part in re.split(r"[,，;；\s]+", str(subnets or "")):
            part = part.strip()
            if not part:
                continue
            try:
                net = ipaddress.ip_network(part if "/" in part else part + "/24", strict=False)
                if net.version != 4:
                    continue
                if net.num_addresses > 1024:
                    continue
                if str(net) not in nets:
                    nets.append(str(net))
            except ValueError:
                continue
        local_ips = set(_local_ipv4s())
        hosts = []
        for n in nets:
            try:
                net = ipaddress.ip_network(n)
            except ValueError:
                continue
            for ip in net.hosts():
                h = str(ip)
                if h in local_ips or h in hosts:
                    continue
                hosts.append(h)
                if len(hosts) >= MAX_SCAN_HOSTS:
                    break
            if len(hosts) >= MAX_SCAN_HOSTS:
                break
        ports = list(range(P2P_PORT_BASE, P2P_PORT_BASE + P2P_SCAN_PORTS))
        if self.p2p_port not in ports:
            ports.append(self.p2p_port)
        tasks = [(h, p) for h in hosts for p in ports]
        found = []
        if tasks:
            with concurrent.futures.ThreadPoolExecutor(max_workers=96) as pool:
                futs = [pool.submit(self._probe_ping, h, p) for h, p in tasks]
                for fut in concurrent.futures.as_completed(futs):
                    try:
                        item = fut.result()
                    except Exception:
                        item = None
                    if item:
                        found.append(item)
        with self.lock:
            for item in found:
                self.discovered[item["id"]] = dict(item, seen=time.time(), source="tcp")
        return {"subnets": nets, "hosts": len(hosts), "ports": len(ports),
                "found": len(found), "truncated": len(hosts) >= MAX_SCAN_HOSTS}

    # ---------- 启动 / 停止 ----------
    def start(self):
        if self._server_thread and self._server_thread.is_alive():
            if self._stop.is_set():
                self._server_thread.join(timeout=1.0)
            if self._server_thread and self._server_thread.is_alive():
                return
        self._stop.clear()
        if not self._start_http():
            return
        self._start_udp()
        self._maintain_thread = threading.Thread(target=self._maintain_loop, daemon=True,
                                                 name="gd-sync-maintain")
        self._maintain_thread.start()
        self.log.info("局域网同步已启动 | p2p=%s | name=%s", self.p2p_port, self.device_name())

    def _start_http(self) -> bool:
        for i in range(20):
            port = self.p2p_port + i
            try:
                httpd = ThreadingHTTPServer(("0.0.0.0", port), type("P2PHandler", (_P2PHandler,),
                                                                   {"service": self}))
                httpd.daemon_threads = True
                self.httpd = httpd
                self.p2p_port = port
                self._server_thread = threading.Thread(target=httpd.serve_forever, daemon=True,
                                                       name="gd-sync-http")
                self._server_thread.start()
                return True
            except OSError as e:
                if i == 19:
                    self.last_error = "P2P 端口无法监听：%s" % e
                    self.log.warning(self.last_error)
        return False

    def _start_udp(self):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            except OSError:
                pass
            s.bind(("0.0.0.0", DISCOVERY_PORT + max(0, self.main_port - 8765)))
            s.settimeout(1.0)
            self._udp = s
            threading.Thread(target=self._udp_loop, daemon=True, name="gd-sync-udp").start()
        except OSError as e:
            self.log.info("UDP 发现未启动（可手动添加设备）：%s", e)

    def stop(self):
        self._stop.set()
        if self.httpd is not None:
            try:
                threading.Thread(target=self.httpd.shutdown, daemon=True).start()
            except Exception:
                pass
            self.httpd = None
        if self._udp is not None:
            try:
                self._udp.close()
            except OSError:
                pass
            self._udp = None
        t = self._maintain_thread
        if t and t.is_alive():
            t.join(timeout=1.5)
        self._maintain_thread = None
        self.log.info("局域网同步已停止")

    def _udp_loop(self):
        while not self._stop.is_set() and self._udp is not None:
            try:
                data, addr = self._udp.recvfrom(4096)
                obj = json.loads(data.decode("utf-8", "replace"))
            except socket.timeout:
                continue
            except (OSError, ValueError):
                continue
            if not isinstance(obj, dict) or obj.get("gd") != "gd_disc":
                continue
            pid = str(obj.get("id") or "")
            if not pid or pid == self.instance_id:
                continue
            with self.lock:
                self.discovered[pid] = {
                    "id": pid, "name": obj.get("name") or "未命名设备",
                    "ip": addr[0], "p2p_port": int(obj.get("p2p_port") or P2P_PORT_BASE),
                    "email_masked": obj.get("email_masked") or "",
                    "seen": time.time(),
                }

    def _broadcast(self):
        if self._udp is None:
            return
        payload = {"gd": "gd_disc", "id": self.instance_id, "name": self.device_name(),
                   "p2p_port": self.p2p_port, "email_masked": self._mail_info()["email_masked"]}
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        targets = ["255.255.255.255"]
        for ip in _local_ipv4s():
            try:
                net = ipaddress.ip_network(ip + "/24", strict=False)
                b = str(net.broadcast_address)
                if b not in targets:
                    targets.append(b)
            except ValueError:
                pass
        for target in targets:
            try:
                self._udp.sendto(data, (target, DISCOVERY_PORT + max(0, self.main_port - 8765)))
            except OSError:
                pass

    def _maintain_loop(self):
        while not self._stop.is_set():
            try:
                self.refresh_peers()
                self._broadcast()
            except Exception:
                pass
            self._stop.wait(8)

    # ---------- HTTP 调用与签名 ----------
    def _sign(self, secret: str, method: str, path: str, body: bytes, ts: str, nonce: str) -> str:
        msg = "%s\n%s\n%s\n%s\n%s" % (method.upper(), path, ts, nonce,
                                      hashlib.sha256(body or b"").hexdigest())
        return hmac.new(secret.encode("utf-8"), msg.encode("utf-8"), hashlib.sha256).hexdigest()

    def _headers(self, p: dict, method: str, path: str, body: bytes) -> dict:
        ts = str(int(time.time()))
        nonce = secrets.token_hex(10)
        sig = self._sign(p["secret"], method, path, body, ts, nonce)
        return {"Content-Type": "application/json", "X-GD-Peer": self.instance_id,
                "X-GD-Ts": ts, "X-GD-Nonce": nonce, "X-GD-Signature": sig}

    def verify_request(self, method: str, path: str, body: bytes, headers) -> dict | None:
        pid = (headers.get("X-GD-Peer") or "").strip()
        ts = (headers.get("X-GD-Ts") or "").strip()
        nonce = (headers.get("X-GD-Nonce") or "").strip()
        sig = (headers.get("X-GD-Signature") or "").strip()
        if not (pid and ts and nonce and sig):
            return None
        try:
            if abs(time.time() - int(ts)) > 300:
                return None
        except ValueError:
            return None
        with self.lock:
            p = self.peers.get(pid)
            if not p or not p.get("secret"):
                return None
            if nonce in self._seen_nonces:
                return None
        expected = self._sign(p["secret"], method, path, body, ts, nonce)
        if not hmac.compare_digest(expected, sig):
            return None
        with self.lock:
            self._seen_nonces[nonce] = time.time()
            if len(self._seen_nonces) > 500:
                old = sorted(self._seen_nonces.items(), key=lambda x: x[1])[:200]
                for k, _ in old:
                    self._seen_nonces.pop(k, None)
        return p

    def _request(self, method: str, host: str, port: int, path: str, body: dict | None = None,
                 peer: dict | None = None, timeout: float = 5.0) -> tuple[int, dict]:
        raw = json.dumps(body or {}, ensure_ascii=False).encode("utf-8") if body is not None else b""
        headers = {"Content-Type": "application/json"}
        if peer:
            headers.update(self._headers(peer, method, path, raw))
        req = urllib.request.Request("http://%s:%d%s" % (host, int(port), path), data=raw or None,
                                     headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read().decode("utf-8", "replace")
                try:
                    obj = json.loads(data)
                except ValueError:
                    obj = {"ok": False, "message": data[:200]}
                return resp.status, obj if isinstance(obj, dict) else {}
        except urllib.error.HTTPError as e:
            try:
                obj = json.loads(e.read().decode("utf-8", "replace"))
            except Exception:
                obj = {}
            return e.code, obj if isinstance(obj, dict) else {}
        except Exception as e:
            return 0, {"ok": False, "message": "%s: %s" % (type(e).__name__, str(e)[:120])}

    # ---------- 全量数据同步（等价于合并导入） ----------
    def _full_set(self, **kw):
        with self._full_lock:
            self._full_state.update(kw)

    def full_snapshot(self) -> dict:
        with self._full_lock:
            st = dict(self._full_state)
            st["details"] = [dict(x) for x in (self._full_state.get("details") or [])]
            return st

    def build_export(self) -> dict:
        """为已配对节点生成不含配置/密钥的热备份，返回临时 zip 路径。"""
        if self.inst is None:
            return {"ok": False, "message": "本机实例未就绪"}
        tmpdir = tempfile.mkdtemp(prefix="gd-p2p-export-")
        try:
            from .export import backup_zip
            with self._export_lock:
                res = backup_zip(self.inst, include_secrets=False,
                                 include_config=False, to_dir=tmpdir)
            if not res.get("ok"):
                shutil.rmtree(tmpdir, ignore_errors=True)
                return res
            res["tmpdir"] = tmpdir
            return res
        except Exception as e:
            shutil.rmtree(tmpdir, ignore_errors=True)
            return {"ok": False, "message": "%s: %s" % (type(e).__name__, e)}

    def start_full_sync(self, peer_id: str = "") -> dict:
        if not self.auto_sync:
            return {"ok": False, "message": "请先打开本机的自动同步"}
        with self._full_lock:
            if self._full_state.get("running"):
                return {"ok": False, "message": "全量同步正在进行，请稍候"}
            self._full_state.update({
                "running": True, "phase": "refresh", "message": "正在检查在线设备…",
                "percent": 2, "started_at": iso_bj(), "finished_at": "",
                "error": "", "peers": 0, "done": 0, "details": [],
            })
        threading.Thread(target=self._full_worker, args=(str(peer_id or ""),),
                         daemon=True, name="gd-sync-full").start()
        return {"ok": True, "message": "已开始全量同步", "full_sync": self.full_snapshot()}

    def _download_export(self, p: dict) -> dict:
        path = "/p2p/v1/export"
        safe = re.sub(r"[^\w\u4e00-\u9fa5.-]+", "_", p.get("name") or "peer")[:24] or "peer"
        name = "GoldDesk-同步-%s-%s.zip" % (safe, time.strftime("%Y%m%d-%H%M%S"))
        exports = os.path.join(self.data_dir, "exports")
        os.makedirs(exports, exist_ok=True)
        out = os.path.join(exports, name)
        if os.path.exists(out):
            out = os.path.join(exports, name[:-4] + "-" + secrets.token_hex(3) + ".zip")
        tmp = out + ".part"
        headers = self._headers(p, "GET", path, b"")
        req = urllib.request.Request(
            "http://%s:%d%s" % (p.get("host") or "", int(p.get("p2p_port") or P2P_PORT_BASE), path),
            headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                if resp.status != 200:
                    return {"ok": False, "message": "对方导出接口返回 HTTP %s" % resp.status}
                declared = int(resp.headers.get("Content-Length") or 0)
                if declared > FULL_SYNC_MAX_BYTES:
                    return {"ok": False, "message": "对方备份超过 512MB，已中止"}
                n = 0
                with open(tmp, "wb") as f:
                    while True:
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        n += len(chunk)
                        if n > FULL_SYNC_MAX_BYTES:
                            raise ValueError("对方备份超过 512MB，已中止")
                        f.write(chunk)
            if n < 4:
                raise ValueError("对方返回的不是有效备份 zip")
            with open(tmp, "rb") as f:
                if f.read(2) != b"PK":
                    raise ValueError("对方返回的不是有效备份 zip")
            os.replace(tmp, out)
            return {"ok": True, "name": os.path.basename(out), "size": n}
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read().decode("utf-8", "replace")).get("message") or ""
            except Exception:
                msg = ""
            return {"ok": False, "message": msg or "对方导出接口返回 HTTP %s" % e.code}
        except Exception as e:
            return {"ok": False, "message": "%s: %s" % (type(e).__name__, str(e)[:160])}
        finally:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass

    def push_platforms(self, peer_id: str, platforms: list) -> dict:
        """把本机已登录平台的 Cookie 加密推送到指定已配对在线设备。

        只发送用户勾选的平台；不会修改对方其他平台。载荷用配对密钥派生的
        流密钥加密并带 HMAC 校验，避免 Cookie 值在局域网 HTTP 上明文传输。
        """
        if not self.auto_sync:
            return {"ok": False, "message": "请先打开本机的自动同步"}
        peer_id = str(peer_id or "").strip()
        keys = []
        for key in platforms or []:
            key = str(key or "").strip().lower()
            if key and key not in keys:
                keys.append(key)
        if not peer_id:
            return {"ok": False, "message": "请选择要同步到的设备"}
        if not keys:
            return {"ok": False, "message": "请至少勾选一个平台"}
        with self._platform_lock:
            self.refresh_peers(force=True)
            with self.lock:
                p = self.peers.get(peer_id)
                if not p:
                    return {"ok": False, "message": "未找到该设备，请重新发现并配对"}
                if self._online(p) is False:
                    return {"ok": False, "message": "对方设备离线，请先在对方电脑打开程序并开启自动同步"}
                p = dict(p)
            try:
                from .platforms import PLATFORMS, status as platform_status
                import launcher
            except Exception as e:
                return {"ok": False, "message": "平台模块未就绪：%s" % (type(e).__name__,)}

            rows = {}
            try:
                for row in (platform_status(self.data_dir).get("platforms") or []):
                    rows[row.get("key")] = row
            except Exception:
                rows = {}
            payload_platforms = []
            skipped = []
            for key in keys:
                conf = PLATFORMS.get(key)
                if not conf:
                    skipped.append({"platform": key, "reason": "未知平台"})
                    continue
                if not (rows.get(key) or {}).get("logged_in"):
                    skipped.append({"platform": key, "name": conf.get("name") or key,
                                    "reason": "本机该平台未登录"})
                    continue
                exp = launcher.export_platform_cookies(key)
                if not exp.get("ok"):
                    skipped.append({"platform": key, "name": conf.get("name") or key,
                                    "reason": exp.get("message") or "Cookie 导出失败"})
                    continue
                if not exp.get("cookies"):
                    skipped.append({"platform": key, "name": conf.get("name") or key,
                                    "reason": "没有读到有效 Cookie"})
                    continue
                payload_platforms.append({
                    "key": key,
                    "name": conf.get("name") or key,
                    "cookies": exp.get("cookies") or [],
                })
            if not payload_platforms:
                return {"ok": False, "message": "没有可同步的已登录平台", "skipped": skipped}

            payload = {
                "from": self.instance_id,
                "from_name": self.status_payload().get("name") or "",
                "ts": iso_bj(),
                "platforms": payload_platforms,
            }
            envelope = seal_platform_payload(str(p.get("secret") or ""), payload)
            raw_size = len(json.dumps(envelope, ensure_ascii=False).encode("utf-8"))
            if raw_size > 6 * 1024 * 1024:
                return {"ok": False, "message": "平台 Cookie 包超过 6MB，请减少勾选平台"}
            status, obj = self._request(
                "POST", p.get("host") or "", int(p.get("p2p_port") or P2P_PORT_BASE),
                "/p2p/v1/platform/import", {"package": envelope}, peer=p, timeout=60)
            if status != 200:
                return {"ok": False, "message": (obj or {}).get("message") or
                        "对方接收失败（HTTP %s）" % (status or "无响应"), "skipped": skipped}
            if not obj.get("ok"):
                return {"ok": False, "message": obj.get("message") or "对方未能导入平台登录态",
                        "skipped": skipped, "results": obj.get("results") or []}
            return {"ok": True, "message": obj.get("message") or "平台登录态已同步",
                    "peer": p.get("name") or p.get("id") or "",
                    "results": obj.get("results") or [], "skipped": skipped,
                    "sent": [x.get("name") or x.get("key") for x in payload_platforms]}

    def receive_platform_package(self, secret: str, package: dict) -> dict:
        """接收并导入已配对设备推送的平台 Cookie 包。"""
        try:
            obj = open_platform_payload(secret, package)
        except ValueError as e:
            return {"ok": False, "message": str(e)}
        except Exception as e:
            return {"ok": False, "message": "同步包解析失败：%s" % (type(e).__name__,)}
        source = str(obj.get("from") or "")
        if source and source == self.instance_id:
            return {"ok": False, "message": "不能同步到本机自身"}
        from .platforms import PLATFORMS, sync_live_state
        import launcher
        results = []
        for item in obj.get("platforms") or []:
            if not isinstance(item, dict):
                continue
            key = str(item.get("key") or "").strip().lower()
            conf = PLATFORMS.get(key)
            if not conf:
                results.append({"key": key, "ok": False, "message": "未知平台"})
                continue
            cookies = item.get("cookies") or []
            if not isinstance(cookies, list) or not cookies:
                results.append({"key": key, "name": conf.get("name") or key,
                                "ok": False, "message": "没有 Cookie"})
                continue
            cleared = launcher.clear_platform_cookies(key)
            if not cleared.get("ok"):
                results.append({"key": key, "name": conf.get("name") or key,
                                "ok": False, "message": "清理旧 Cookie 失败：%s" %
                                (cleared.get("message") or "")})
                continue
            imp = launcher.import_platform_cookies(key, cookies)
            if not imp.get("ok"):
                try:
                    sync_live_state(self.data_dir, key, [], logged=False)
                except Exception:
                    pass
                results.append({"key": key, "name": conf.get("name") or key,
                                "ok": False, "message": imp.get("message") or "导入失败"})
                continue
            names = []
            for c in cookies:
                try:
                    n = str(c.get("name") or "")
                    if n and n not in names:
                        names.append(n)
                except Exception:
                    pass
            try:
                sync_live_state(self.data_dir, key, names, logged=True)
            except Exception:
                pass
            results.append({"key": key, "name": conf.get("name") or key,
                            "ok": True, "message": "已导入 %d 个 Cookie" % int(imp.get("count") or 0)})
        ok_rows = [x for x in results if x.get("ok")]
        fail_rows = [x for x in results if not x.get("ok")]
        if not ok_rows:
            return {"ok": False, "message": "平台登录态导入失败", "results": results}
        msg = "已同步 %d 个平台" % len(ok_rows)
        if fail_rows:
            msg += "，%d 个失败" % len(fail_rows)
        return {"ok": True, "message": msg, "results": results}

    def _full_worker(self, peer_id: str):
        name = ""
        details = []
        try:
            self.refresh_peers(force=True)
            with self.lock:
                peers = [p for p in self.peers.values() if self._online(p)]
            if peer_id:
                peers = [p for p in peers if p.get("id") == peer_id]
            peers.sort(key=lambda p: p.get("name") or "")
            self._full_set(peers=len(peers), phase="targets",
                           message="共 %d 台在线设备" % len(peers), percent=5)
            if not peers:
                raise RuntimeError("没有在线的已配对设备，请先打开对方自动同步并完成配对")
            for i, p in enumerate(peers, 1):
                name = p.get("name") or p.get("id") or "设备"
                base = 5 + int(88 * (i - 1) / len(peers))
                self._full_set(phase="download", message="正在拉取 %s 的备份（%d/%d）…" % (name, i, len(peers)),
                               percent=base)
                dl = self._download_export(p)
                if not dl.get("ok"):
                    details.append({"id": p.get("id"), "name": name, "ok": False,
                                    "message": dl.get("message") or "拉取失败"})
                    continue
                self._full_set(phase="merge", message="正在合并 %s 的数据（%d/%d）…" % (name, i, len(peers)),
                               percent=base + 4)
                res = None
                try:
                    from .merge import merge_backup
                    res = merge_backup(self.inst, dl["name"], list(FULL_SYNC_SECTIONS))
                finally:
                    try:
                        os.remove(os.path.join(self.data_dir, "exports", dl["name"]))
                    except OSError:
                        pass
                d = {"id": p.get("id"), "name": name, "ok": bool(res and res.get("ok")),
                     "message": (res or {}).get("message") or "合并失败",
                     "documents": (res or {}).get("documents") or {},
                     "summary": (res or {}).get("summary") or {}}
                details.append(d)
                self._full_set(done=sum(1 for x in details if x.get("ok")), details=details,
                               percent=base + 8)
            ok_n = sum(1 for x in details if x.get("ok"))
            if not ok_n:
                raise RuntimeError(details[0].get("message") if details else "没有可同步的设备")
            docs = sum(int((x.get("documents") or {}).get("added") or 0) for x in details if x.get("ok"))
            news = sum(int((x.get("summary") or {}).get("news") or 0) for x in details if x.get("ok"))
            tasks = sum(int((x.get("summary") or {}).get("tasks") or 0) for x in details if x.get("ok"))
            msg = "完成 %d/%d 台：文档 +%d，新闻/榜单 +%d，任务 +%d，其余类别已合并" % (
                ok_n, len(details), docs, news, tasks)
            failed = [x for x in details if not x.get("ok")]
            self.last_full_sync = iso_bj()
            self.last_error = "; ".join("%s：%s" % (x["name"], x["message"]) for x in failed)[:200]
            self.db.audit("sync_full", msg)
            self.db.event("info" if not failed else "warning", "局域网全量同步：" + msg)
            self._full_set(running=False, phase="done", message=msg, percent=100,
                           finished_at=iso_bj(), details=details,
                           error=self.last_error)
        except Exception as e:
            self.last_error = "%s: %s" % (name or "全量同步", e)
            self._full_set(running=False, phase="error", message="全量同步失败：" + str(e),
                           finished_at=iso_bj(), error=str(e), details=details)
            try:
                self.db.event("warning", "局域网全量同步失败：%s" % e)
            except Exception:
                pass

    # ---------- 配对 ----------
    def start_pair_code(self) -> dict:
        if not self.auto_sync:
            return {"ok": False, "message": "请先打开本机的自动同步"}
        self.pair_code = "%06d" % (secrets.randbelow(900000) + 100000)
        self.pair_expire = time.time() + PAIR_TTL
        self.pair_attempts = 0
        return {"ok": True, "code": self.pair_code, "expires_in": PAIR_TTL,
                "p2p_port": self.p2p_port, "ip": _local_ip()}

    def accept_pair(self, body: dict, client_ip: str) -> dict:
        if not self.auto_sync:
            return {"ok": False, "message": "对方未开启自动同步"}
        code = str(body.get("code") or "").strip()
        if not self.pair_code or time.time() > self.pair_expire:
            return {"ok": False, "message": "配对码已失效，请在对方设备重新生成"}
        self.pair_attempts += 1
        if self.pair_attempts > 10:
            self.pair_code = ""
            return {"ok": False, "message": "配对尝试过多，请重新生成配对码"}
        if not hmac.compare_digest(code, self.pair_code):
            return {"ok": False, "message": "配对码不正确"}
        pid = str(body.get("id") or "").strip()
        if not pid or pid == self.instance_id:
            return {"ok": False, "message": "设备标识无效"}
        secret = secrets.token_hex(24)
        p = {
            "id": pid, "name": str(body.get("name") or "未命名设备")[:40],
            "host": client_ip, "p2p_port": int(body.get("p2p_port") or P2P_PORT_BASE),
            "secret": secret,
            "email": str(body.get("email") or ""),
            "email_masked": str(body.get("email_masked") or ""),
            "sender_fp": str(body.get("sender_fp") or ""),
            "recipients_fp": str(body.get("recipients_fp") or ""),
            "auto_sync": bool(body.get("auto_sync")),
            "mail_dedupe": bool(body.get("mail_dedupe")),
            "paired_at": iso_bj(), "last_seen": iso_bj(),
            "last_ok": time.time(), "last_check": time.time(), "fail_count": 0,
        }
        with self.lock:
            self.peers[pid] = p
        self._save_peers()
        self.pair_code = ""
        self.pair_expire = 0
        self.db.audit("sync_pair", "配对新增设备：%s (%s)" % (p["name"], p["host"]))
        return {"ok": True, "secret": secret, "self": self.status_payload()}

    def pair_with(self, host: str, port, code: str) -> dict:
        host = (host or "").strip()
        if "://" in host:
            host = urllib.parse.urlsplit(host).hostname or host
        try:
            port = int(port or P2P_PORT_BASE)
        except (TypeError, ValueError):
            port = P2P_PORT_BASE
        if not host:
            return {"ok": False, "message": "请填写对方设备的 IP 地址"}
        if not self.auto_sync:
            return {"ok": False, "message": "请先打开本机的自动同步"}
        payload = self.status_payload()
        payload["code"] = str(code or "").strip()
        status, obj = self._request("POST", host, port, "/p2p/v1/pair",
                                    body=payload, timeout=6)
        if status != 200 or not obj.get("ok"):
            return {"ok": False, "message": obj.get("message") or "配对失败（HTTP %s）" % status}
        me = obj.get("self") or {}
        pid = str(me.get("id") or "")
        if not pid:
            return {"ok": False, "message": "配对响应缺少设备标识"}
        p = {
            "id": pid, "name": str(me.get("name") or "未命名设备")[:40],
            "host": host, "p2p_port": int(me.get("p2p_port") or P2P_PORT_BASE),
            "secret": obj.get("secret") or "",
            "email": str(me.get("email") or ""),
            "email_masked": str(me.get("email_masked") or ""),
            "sender_fp": str(me.get("sender_fp") or ""),
            "recipients_fp": str(me.get("recipients_fp") or ""),
            "auto_sync": bool(me.get("auto_sync")),
            "mail_dedupe": bool(me.get("mail_dedupe")),
            "paired_at": iso_bj(), "last_seen": iso_bj(),
            "last_ok": time.time(), "last_check": time.time(), "fail_count": 0,
        }
        with self.lock:
            self.peers[pid] = p
            self.discovered.pop(pid, None)
        self._save_peers()
        self.db.audit("sync_pair", "已配对设备：%s (%s)" % (p["name"], p["host"]))
        threading.Thread(target=self.sync_now, daemon=True).start()
        return {"ok": True, "peer": self._peer_public(p), "status": self.public_status()}

    def remove_peer(self, peer_id: str) -> dict:
        with self.lock:
            p = self.peers.pop(str(peer_id), None)
        if not p:
            return {"ok": False, "message": "设备不存在"}
        self._save_peers()
        self.db.audit("sync_remove", "移除设备：%s (%s)" % (p.get("name"), p.get("host")))
        return {"ok": True, "status": self.public_status()}

    # ---------- 状态刷新 ----------
    def refresh_peers(self, force: bool = True):
        with self.lock:
            targets = list(self.peers.values())
        changed = False
        for p in targets:
            now = time.time()
            if not force and (now - float(p.get("last_check") or 0) < 10):
                continue
            status, obj = self._request("GET", p.get("host") or "", int(p.get("p2p_port") or P2P_PORT_BASE),
                                        "/p2p/v1/status", peer=p, timeout=3)
            if status == 200 and obj.get("ok"):
                p["name"] = obj.get("name") or p.get("name")
                p["email"] = obj.get("email") or p.get("email")
                p["email_masked"] = obj.get("email_masked") or p.get("email_masked")
                p["sender_fp"] = obj.get("sender_fp") or ""
                p["recipients_fp"] = obj.get("recipients_fp") or ""
                p["auto_sync"] = bool(obj.get("auto_sync"))
                p["mail_dedupe"] = bool(obj.get("mail_dedupe"))
                p["p2p_port"] = int(obj.get("p2p_port") or p.get("p2p_port") or P2P_PORT_BASE)
                p["last_seen"] = obj.get("time") or iso_bj()
                p["last_ok"] = now
                p["last_check"] = now
                p["fail_count"] = 0
                p["last_error"] = ""
                changed = True
            else:
                p["last_check"] = now
                p["fail_count"] = int(p.get("fail_count") or 0) + 1
                p["last_error"] = str(obj.get("message") or "连接失败")[:120]
                changed = True
        if changed:
            self._save_peers()

    # ---------- 邮件防重 ----------
    def mail_key(self, subject: str, report_meta: dict | None, kind: str = "report") -> str:
        mi = self._mail_info()
        meta = report_meta or {}
        typ = str(meta.get("report_type") or kind or "report")
        date = str(meta.get("report_date") or meta.get("date") or "")
        return _fp("|".join([mi["sender_fp"], mi["recipients_fp"], typ, date,
                             _norm_subject(subject)]), 32)

    def ledger_get(self, key: str) -> dict | None:
        try:
            row = self.db.one("SELECT * FROM sync_mail_ledger WHERE dedupe_key=?", (key,))
            return dict(row) if row else None
        except Exception:
            return None

    def ledger_put(self, rec: dict):
        try:
            self.db.run("""INSERT OR REPLACE INTO sync_mail_ledger
                           (dedupe_key,kind,period_key,sender_fp,recipients_fp,subject,
                            message_id,status,owner_peer,sent_at,updated_at,detail)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (rec.get("dedupe_key"), rec.get("kind"), rec.get("period_key"),
                         rec.get("sender_fp"), rec.get("recipients_fp"), rec.get("subject"),
                         rec.get("message_id"), rec.get("status"), rec.get("owner_peer"),
                         rec.get("sent_at"), iso_bj(), rec.get("detail")))
        except Exception as e:
            self.log.warning("写邮件账本失败：%s", e)

    def _eligible(self) -> list[dict]:
        mi = self._mail_info()
        if not mi["smtp_configured"]:
            return []
        with self.lock:
            peers = list(self.peers.values())
        out = []
        for p in peers:
            if not self._online(p):
                continue
            if not p.get("auto_sync") or not p.get("mail_dedupe"):
                continue
            if p.get("sender_fp") != mi["sender_fp"] or p.get("recipients_fp") != mi["recipients_fp"]:
                continue
            out.append(p)
        return out

    def mail_gate(self, key: str, subject: str, meta: dict | None) -> dict:
        """返回 {action: local|skip|proxy, ...}。只在邮件通道已配置时生效。"""
        if not self.auto_sync or not self.mail_dedupe:
            return {"action": "local", "mode": "single"}
        mi = self._mail_info()
        if not mi["smtp_configured"]:
            return {"action": "local", "mode": "single"}
        rec = self.ledger_get(key)
        if rec and rec.get("status") == "sent":
            return {"action": "skip", "mode": "cluster",
                    "message": "同一封邮件已由 %s 于 %s 发送，本机跳过" %
                               (rec.get("owner_peer") or "其他设备", rec.get("sent_at") or ""),
                    "message_id": rec.get("message_id") or ""}
        self.refresh_peers(force=False)
        eligible = [p for p in self._eligible() if p.get("id") != self.instance_id]
        ids = [self.instance_id] + [p["id"] for p in eligible]
        leader = min(ids)
        if leader != self.instance_id:
            target = next((p for p in eligible if p.get("id") == leader), None)
            if target:
                return {"action": "proxy", "mode": "cluster", "leader": target}
        return {"action": "local", "mode": "cluster"}

    def forward_mail(self, leader: dict, key: str, payload: dict) -> dict:
        status, obj = self._request("POST", leader.get("host") or "",
                                    int(leader.get("p2p_port") or P2P_PORT_BASE),
                                    "/p2p/v1/mail",
                                    body={"key": key, "mail": payload}, peer=leader, timeout=30)
        if status == 200 and obj.get("ok"):
            return obj
        return {"ok": False, "message": obj.get("message") or "转发到主设备失败（HTTP %s）" % status}

    def handle_proxy_mail(self, body: dict, peer: dict) -> dict:
        key = str(body.get("key") or "")
        mail = body.get("mail") or {}
        if not key or not isinstance(mail, dict):
            return {"ok": False, "message": "转发内容不完整"}
        rec = self.ledger_get(key)
        if rec and rec.get("status") == "sent":
            return {"ok": True, "skipped": True, "message_id": rec.get("message_id") or "",
                    "message": "该邮件已发送，返回已有记录"}
        if not self.mailer:
            return {"ok": False, "message": "本机邮件通道未就绪"}
        result = self.mailer.send_proxy(key, mail)
        return result

    def record_sent(self, key: str, subject: str, meta: dict | None, message_id: str,
                    owner: str | None = None):
        if not key:
            return
        mi = self._mail_info()
        rec = {"dedupe_key": key, "kind": (meta or {}).get("report_type") or "report",
               "period_key": (meta or {}).get("report_date") or "",
               "sender_fp": mi["sender_fp"], "recipients_fp": mi["recipients_fp"],
               "subject": subject, "message_id": message_id, "status": "sent",
               "owner_peer": owner or self.instance_id, "sent_at": iso_bj(), "detail": ""}
        self.ledger_put(rec)
        threading.Thread(target=self._announce_sent, args=(rec,), daemon=True).start()

    def _announce_sent(self, rec: dict):
        try:
            self.broadcast_sent(rec)
            self.sync_now()
        except Exception:
            pass

    def broadcast_sent(self, rec: dict):
        if not self.auto_sync:
            return
        with self.lock:
            peers = [p for p in self.peers.values() if self._online(p)]
        for p in peers:
            try:
                self._request("POST", p.get("host") or "", int(p.get("p2p_port") or P2P_PORT_BASE),
                              "/p2p/v1/sent", body={"record": rec}, peer=p, timeout=4)
            except Exception:
                pass

    def receive_ledger(self, body: dict) -> dict:
        rec = body.get("record") or {}
        key = str(rec.get("dedupe_key") or "")
        if key and rec.get("status") == "sent":
            old = self.ledger_get(key)
            if not old:
                self.ledger_put({
                    "dedupe_key": key, "kind": rec.get("kind"), "period_key": rec.get("period_key"),
                    "sender_fp": rec.get("sender_fp"), "recipients_fp": rec.get("recipients_fp"),
                    "subject": rec.get("subject"), "message_id": rec.get("message_id"),
                    "status": "sent", "owner_peer": rec.get("owner_peer"),
                    "sent_at": rec.get("sent_at"), "detail": "来自局域网同步",
                })
        return {"ok": True}

    def record_received(self, key: str, subject: str, meta: dict | None, message_id: str,
                        owner: str, sent_at: str = ""):
        if not key or not message_id:
            return
        mi = self._mail_info()
        self.ledger_put({
            "dedupe_key": key, "kind": (meta or {}).get("report_type") or "report",
            "period_key": (meta or {}).get("report_date") or "",
            "sender_fp": mi["sender_fp"], "recipients_fp": mi["recipients_fp"],
            "subject": subject, "message_id": message_id, "status": "sent",
            "owner_peer": owner or "局域网主设备", "sent_at": sent_at or iso_bj(),
            "detail": "由主设备代发",
        })

    def _bundle(self) -> dict:
        try:
            rows = self.db.rows("SELECT * FROM sync_mail_ledger ORDER BY updated_at DESC LIMIT 300")
        except Exception:
            rows = []
        return {"ledger": [dict(r) for r in rows]}

    def handle_bundle(self, body: dict) -> dict:
        incoming = body.get("ledger") or []
        if isinstance(incoming, list):
            for r in incoming[:500]:
                if not isinstance(r, dict) or not r.get("dedupe_key"):
                    continue
                if r.get("status") != "sent":
                    continue
                if self.ledger_get(r["dedupe_key"]):
                    continue
                self.ledger_put({
                    "dedupe_key": r.get("dedupe_key"), "kind": r.get("kind"),
                    "period_key": r.get("period_key"), "sender_fp": r.get("sender_fp"),
                    "recipients_fp": r.get("recipients_fp"), "subject": r.get("subject"),
                    "message_id": r.get("message_id"), "status": "sent",
                    "owner_peer": r.get("owner_peer"), "sent_at": r.get("sent_at"),
                    "detail": "局域网账本同步",
                })
        return {"ok": True, **self._bundle()}

    def sync_now(self) -> dict:
        if not self.auto_sync:
            return {"ok": False, "message": "本机未开启自动同步"}
        self.refresh_peers(force=True)
        with self.lock:
            peers = [p for p in self.peers.values() if self._online(p)]
        merged = 0
        for p in peers:
            status, obj = self._request("POST", p.get("host") or "", int(p.get("p2p_port") or P2P_PORT_BASE),
                                        "/p2p/v1/bundle", body=self._bundle(), peer=p, timeout=8)
            if status == 200 and obj.get("ok"):
                for r in (obj.get("ledger") or []):
                    if isinstance(r, dict) and r.get("dedupe_key") and r.get("status") == "sent":
                        if not self.ledger_get(r["dedupe_key"]):
                            self.ledger_put({
                                "dedupe_key": r.get("dedupe_key"), "kind": r.get("kind"),
                                "period_key": r.get("period_key"), "sender_fp": r.get("sender_fp"),
                                "recipients_fp": r.get("recipients_fp"), "subject": r.get("subject"),
                                "message_id": r.get("message_id"), "status": "sent",
                                "owner_peer": r.get("owner_peer"), "sent_at": r.get("sent_at"),
                                "detail": "局域网账本同步",
                            })
                            merged += 1
        self.last_sync = iso_bj()
        self.last_error = ""
        with self.lock:
            self._save_peers()
        return {"ok": True, "peers": len(peers), "merged": merged, "last_sync": self.last_sync}
