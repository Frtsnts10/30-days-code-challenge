"""Pure-Python core: history store, clipboard backends and the polling monitor.

Nothing here imports a GUI or tray library, so it is fully unit-testable.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_FILE = Path.home() / ".clipboard_history.json"


class ClipboardError(RuntimeError):
    """Raised when the system clipboard is unavailable."""


# ---------------------------------------------------------------- backends
class ClipboardBackend:
    def get(self) -> str:
        raise NotImplementedError

    def set(self, text: str) -> None:
        raise NotImplementedError


class MemoryBackend(ClipboardBackend):
    """In-memory clipboard, used by the tests."""

    def __init__(self, text: str = "") -> None:
        self.text = text

    def get(self) -> str:
        return self.text

    def set(self, text: str) -> None:
        self.text = text


class PyperclipBackend(ClipboardBackend):
    """Real clipboard through pyperclip (Windows, macOS, Linux with xclip/xsel/wl-clipboard)."""

    def __init__(self) -> None:
        try:
            import pyperclip
        except ImportError as exc:
            raise ClipboardError("pyperclip is not installed (pip install -r requirements.txt)") from exc
        self._p = pyperclip

    def get(self) -> str:
        try:
            return self._p.paste() or ""
        except self._p.PyperclipException as exc:
            raise ClipboardError(f"clipboard unavailable: {exc}") from exc

    def set(self, text: str) -> None:
        try:
            self._p.copy(text)
        except self._p.PyperclipException as exc:
            raise ClipboardError(f"clipboard unavailable: {exc}") from exc


# ----------------------------------------------------------------- history
@dataclass
class Entry:
    text: str
    pinned: bool = False
    ts: float = field(default_factory=time.time)

    def preview(self, width: int = 50) -> str:
        one = " ".join(self.text.split())
        return one if len(one) <= width else one[: width - 1] + "…"


def looks_sensitive(text: str) -> bool:
    """Heuristic: one 8-64 char token with upper, lower, digit and symbol (not a URL)."""
    if not 8 <= len(text) <= 64 or re.search(r"\s", text) or "://" in text:
        return False
    return all(re.search(p, text) for p in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]"))


class History:
    """Newest-first list of entries. Pinned entries are listed first and never evicted."""

    def __init__(self, max_size: int = 50, max_len: int = 10_000,
                 skip_sensitive: bool = True, path: Path | str | None = None) -> None:
        if max_size < 1 or max_len < 1:
            raise ValueError("max_size and max_len must be >= 1")
        self.max_size, self.max_len, self.skip_sensitive = max_size, max_len, skip_sensitive
        self.path = Path(path) if path else None
        self._items: list[Entry] = []  # newest first
        if self.path:
            self.load()

    # -- queries
    def entries(self) -> list[Entry]:
        """Display order: pinned first, then newest first. Indexes refer to this order."""
        return [e for e in self._items if e.pinned] + [e for e in self._items if not e.pinned]

    def search(self, query: str) -> list[Entry]:
        q = query.casefold()
        return [e for e in self.entries() if q in e.text.casefold()]

    def get(self, index: int) -> Entry:
        items = self.entries()
        if not 0 <= index < len(items):
            raise IndexError(f"no entry #{index + 1} (history has {len(items)})")
        return items[index]

    # -- mutations
    def add(self, text: str) -> bool:
        """Record text. Returns False if it was rejected by the guards."""
        if not text or not text.strip() or len(text) > self.max_len:
            return False
        if self.skip_sensitive and looks_sensitive(text.strip()):
            return False
        pinned = False
        for e in self._items:
            if e.text == text:  # dedupe: move to top, keep the pin
                pinned = e.pinned
                self._items.remove(e)
                break
        self._items.insert(0, Entry(text, pinned))
        unpinned = [e for e in self._items if not e.pinned]
        for e in reversed(unpinned[self.max_size:]):
            self._items.remove(e)
        self.save()
        return True

    def toggle_pin(self, index: int) -> bool:
        e = self.get(index)
        e.pinned = not e.pinned
        self.save()
        return e.pinned

    def clear(self, keep_pinned: bool = True) -> int:
        before = len(self._items)
        self._items = [e for e in self._items if e.pinned] if keep_pinned else []
        self.save()
        return before - len(self._items)

    # -- persistence
    def save(self) -> None:
        if not self.path:
            return
        data = json.dumps([vars(e) for e in self._items], ensure_ascii=False, indent=1)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.path.parent, prefix=self.path.name, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, self.path)  # atomic: readers never see a half-written file
            try:
                os.chmod(self.path, 0o600)  # history may contain private text
            except OSError:
                pass
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def load(self) -> None:
        if not self.path or not self.path.exists():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            self._items = [Entry(str(d["text"]), bool(d.get("pinned")), float(d.get("ts", 0)))
                           for d in raw if str(d.get("text", "")).strip()]
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            # corrupt file: keep a copy instead of silently overwriting it
            try:
                self.path.replace(self.path.with_name(self.path.name + ".corrupt"))
            except OSError:
                pass
            self._items = []


class Monitor:
    """Polls a backend and feeds changes into a History."""

    def __init__(self, backend: ClipboardBackend, history: History) -> None:
        self.backend, self.history = backend, history
        self.paused = False
        self._last: str | None = None

    def poll_once(self) -> bool:
        """Return True if the history changed."""
        text = self.backend.get()
        if text == self._last:
            return False
        self._last = text  # remember even while paused, so resuming doesn't record stale text
        return False if self.paused else self.history.add(text)

    def copy(self, text: str) -> None:
        self._last = text  # our own write isn't a "new" copy, but add() bumps it to the top
        self.backend.set(text)
        self.history.add(text)
