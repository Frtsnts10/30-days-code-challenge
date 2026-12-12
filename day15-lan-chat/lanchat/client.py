"""Chat client: runs a reader thread and pushes events onto a queue (GUI friendly)."""

import queue
import socket
import threading

from .protocol import ProtocolError, decode, encode, read_lines


class ChatClient:
    def __init__(self):
        self.events = queue.Queue()
        self.sock = None
        self.nick = None

    def connect(self, host: str, port: int, nick: str, timeout: float = 5.0):
        """Connect and join. Raises ConnectionError with a friendly message."""
        try:
            self.sock = socket.create_connection((host, port), timeout=timeout)
        except socket.gaierror:
            raise ConnectionError(f"Unknown host '{host}'") from None
        except (OSError, OverflowError) as exc:
            raise ConnectionError(f"Cannot reach {host}:{port} ({getattr(exc, 'strerror', None) or exc})") from None
        self.sock.settimeout(None)
        reader = self.sock.makefile("rb")
        try:
            self.sock.sendall(encode({"type": "join", "nick": nick}))
            first = next(read_lines(reader), None)
            reply = decode(first) if first else None
        except (OSError, ProtocolError):
            reply = None
        if reply is None:
            self.close()
            raise ConnectionError("Server closed the connection")
        if reply["type"] != "welcome":
            self.close()
            raise ConnectionError(reply.get("text", "Join refused"))
        self.nick = reply["nick"]
        self.events.put(reply)
        threading.Thread(target=self._read, args=(reader,), daemon=True).start()

    def _read(self, reader):
        try:
            for line in read_lines(reader):
                self.events.put(decode(line))
        except (OSError, ProtocolError, ValueError):
            pass
        self.events.put({"type": "disconnected"})

    def send(self, text: str) -> bool:
        try:
            self.sock.sendall(encode({"type": "msg", "text": text}))
            return True
        except (OSError, AttributeError):
            return False

    def close(self):
        if self.sock:
            try:
                self.sock.shutdown(socket.SHUT_RDWR)  # close() alone is deferred while the reader holds the socket
            except OSError:
                pass
            try:
                self.sock.close()
            except OSError:
                pass
            self.sock = None
