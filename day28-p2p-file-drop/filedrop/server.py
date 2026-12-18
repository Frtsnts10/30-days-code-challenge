"""HTTP server (standard library only)."""
import json
import os
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlparse

from .storage import Storage, StorageError

STATIC = os.path.join(os.path.dirname(__file__), "static", "index.html")


def lan_ips():
    """Best-effort list of this machine's LAN IPv4 addresses."""
    ips = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))  # no packet is sent for UDP connect
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    try:
        ips.update(socket.gethostbyname_ex(socket.gethostname())[2])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


class Handler(BaseHTTPRequestHandler):
    server_version = "FileDrop/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if self.server.verbose:
            print(f"\033[90m{self.address_string()} {fmt % args}\033[0m")

    # ---- helpers
    def _send(self, status, body=b"", ctype="application/json", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj).encode())

    def _error(self, exc):
        self.close_connection = True  # body may be unread; do not reuse the socket
        self._json(exc.status, {"error": str(exc)})

    # ---- routes
    def do_GET(self):
        path = urlparse(self.path).path
        try:
            if path == "/":
                with open(STATIC, "rb") as fh:
                    self._send(200, fh.read(), "text/html; charset=utf-8")
            elif path == "/api/files":
                self._json(200, {"files": self.server.storage.list(),
                                 "max_size": self.server.storage.max_size})
            elif path.startswith("/files/"):
                self._download(unquote(path[len("/files/"):]))
            else:
                raise StorageError("Not found.", 404)
        except StorageError as exc:
            self._error(exc)
        except OSError as exc:
            self._error(StorageError(f"Server error: {exc.strerror}", 500))

    do_HEAD = do_GET

    def _download(self, name):
        full = self.server.storage.path(name)
        size = os.path.getsize(full)
        disp = f"attachment; filename*=UTF-8''{quote(name)}"
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", disp)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(full, "rb") as fh:
            while chunk := fh.read(1024 * 1024):
                self.wfile.write(chunk)

    def do_POST(self):
        try:
            if urlparse(self.path).path != "/api/upload":
                raise StorageError("Not found.", 404)
            name = unquote(self.headers.get("X-Filename", ""))
            length = int(self.headers.get("Content-Length", -1))
            stored = self.server.storage.save(name, self.rfile, length)
            self._json(201, {"name": stored})
        except ValueError:
            self._error(StorageError("Bad Content-Length.", 400))
        except StorageError as exc:
            self._error(exc)
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    def do_DELETE(self):
        try:
            path = urlparse(self.path).path
            if not path.startswith("/api/files/"):
                raise StorageError("Not found.", 404)
            self.server.storage.delete(unquote(path[len("/api/files/"):]))
            self._json(200, {"ok": True})
        except StorageError as exc:
            self._error(exc)


class DropServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, storage: Storage, verbose=False):
        super().__init__(addr, Handler)
        self.storage = storage
        self.verbose = verbose


def start_cleanup(storage, ttl_seconds, stop: threading.Event):
    if not ttl_seconds:
        return
    def loop():
        while not stop.wait(60):
            storage.cleanup(ttl_seconds)
    threading.Thread(target=loop, daemon=True).start()
