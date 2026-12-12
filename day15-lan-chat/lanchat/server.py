"""Threaded TCP chat server."""

import socket
import threading
import time

from . import DEFAULT_PORT
from .protocol import ProtocolError, decode, encode, read_lines, validate_nick, validate_text


class ChatServer:
    def __init__(self, host: str = "0.0.0.0", port: int = DEFAULT_PORT, log=print):
        self.log = log
        self.clients = {}  # nick -> socket
        self.lock = threading.Lock()
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind((host, port))  # OSError is handled by the caller
        self.sock.listen(32)
        self.port = self.sock.getsockname()[1]
        self.running = True

    def serve_forever(self):
        while self.running:
            try:
                conn, addr = self.sock.accept()
            except OSError:
                break
            threading.Thread(target=self._handle, args=(conn, addr), daemon=True).start()

    def start(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def stop(self):
        self.running = False
        try:
            self.sock.close()
        except OSError:
            pass
        with self.lock:
            for conn in self.clients.values():
                try:
                    conn.close()
                except OSError:
                    pass
            self.clients.clear()

    def _send(self, conn, message):
        try:
            conn.sendall(encode(message))
        except OSError:
            pass  # the reader thread of that client will clean it up

    def _broadcast(self, message):
        with self.lock:
            targets = list(self.clients.values())
        for conn in targets:
            self._send(conn, message)

    def _users(self):
        with self.lock:
            return sorted(self.clients, key=str.lower)

    def _handle(self, conn, addr):
        nick = None
        conn.settimeout(300)  # drop silent connections after 5 minutes
        try:
            with conn.makefile("rb") as reader:
                for line in read_lines(reader):
                    try:
                        msg = decode(line)
                        if nick is None:
                            nick = self._join(conn, msg, addr)
                        elif msg["type"] == "msg":
                            text = validate_text(msg.get("text"))
                            self._broadcast({"type": "msg", "nick": nick, "text": text, "ts": time.time()})
                        elif msg["type"] != "ping":
                            raise ProtocolError("Unknown message type")
                    except ProtocolError as exc:
                        self._send(conn, {"type": "error", "text": str(exc)})
                        if nick is None:
                            return
        except (OSError, ProtocolError):
            pass
        finally:
            if nick is not None:
                with self.lock:
                    self.clients.pop(nick, None)
                self.log(f"- {nick} left")
                self._broadcast({"type": "leave", "nick": nick, "users": self._users(), "ts": time.time()})
            try:
                conn.close()
            except OSError:
                pass

    def _join(self, conn, msg, addr):
        if msg["type"] != "join":
            raise ProtocolError("Send a 'join' message first")
        nick = validate_nick(msg.get("nick"))
        with self.lock:
            if any(n.lower() == nick.lower() for n in self.clients):
                raise ProtocolError(f"Nickname '{nick}' is already taken")
            self.clients[nick] = conn
        self.log(f"+ {nick} joined from {addr[0]}")
        self._send(conn, {"type": "welcome", "nick": nick, "users": self._users()})
        self._broadcast({"type": "join", "nick": nick, "users": self._users(), "ts": time.time()})
        return nick


def local_ip() -> str:
    """Best-effort LAN address (no packets are actually sent)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()
