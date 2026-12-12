"""Wire protocol: one JSON object per line (UTF-8, newline terminated)."""

import json
import re

MAX_LINE = 8192
MAX_TEXT = 1000
NICK_RE = re.compile(r"^[\w.\-]{2,20}$")


class ProtocolError(ValueError):
    """Raised for malformed or invalid messages."""


def encode(message: dict) -> bytes:
    return (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")


def decode(line: bytes) -> dict:
    try:
        data = json.loads(line.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProtocolError("Malformed message") from exc
    if not isinstance(data, dict) or not isinstance(data.get("type"), str):
        raise ProtocolError("Message must be an object with a 'type'")
    return data


def validate_nick(nick) -> str:
    if not isinstance(nick, str) or not NICK_RE.match(nick.strip()):
        raise ProtocolError("Nickname must be 2-20 characters: letters, digits, _ . -")
    return nick.strip()


def validate_text(text) -> str:
    if not isinstance(text, str) or not text.strip():
        raise ProtocolError("Empty message")
    text = text.strip()
    if len(text) > MAX_TEXT:
        raise ProtocolError(f"Message too long (max {MAX_TEXT} characters)")
    return text


def read_lines(sock_file):
    """Yield raw lines from a binary file object, rejecting oversized ones."""
    while True:
        line = sock_file.readline(MAX_LINE + 1)
        if not line:
            return
        if len(line) > MAX_LINE and not line.endswith(b"\n"):
            raise ProtocolError("Line too long")
        if line.strip():
            yield line
