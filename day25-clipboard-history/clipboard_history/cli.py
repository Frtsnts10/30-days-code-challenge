"""Headless command-line mode: list / search / copy / pin / add / clear / watch."""
from __future__ import annotations

import time

from .core import ClipboardBackend, ClipboardError, History, Monitor


def _fmt(history: History, entries) -> list[str]:
    order = history.entries()
    return [f"{order.index(e) + 1:>3}. {'📌' if e.pinned else '  '} {e.preview(70)}" for e in entries]


def run(action: str, arg: str | None, history: History, backend: ClipboardBackend | None,
        out=print) -> int:
    """Execute one CLI action. Returns a process exit code."""
    def need_arg(what: str) -> bool:
        if arg is None or not arg.strip():
            out(f"error: '{action}' needs {what}")
            return False
        return True

    def index() -> int | None:
        try:
            return int(arg) - 1  # type: ignore[arg-type]
        except (TypeError, ValueError):
            out(f"error: '{action}' needs an entry number (see 'list')")
            return None

    try:
        if action == "list":
            lines = _fmt(history, history.entries())
            out("\n".join(lines) if lines else "(history is empty)")
        elif action == "search":
            if not need_arg("a search term"):
                return 2
            lines = _fmt(history, history.search(arg))  # type: ignore[arg-type]
            out("\n".join(lines) if lines else f"(no matches for {arg!r})")
        elif action == "copy":
            i = index()
            if i is None:
                return 2
            entry = history.get(i)
            if backend is None:
                raise ClipboardError("no clipboard backend")
            backend.set(entry.text)
            history.add(entry.text)
            out(f"copied: {entry.preview(60)}")
        elif action == "pin":
            i = index()
            if i is None:
                return 2
            out("pinned" if history.toggle_pin(i) else "unpinned")
        elif action == "add":
            if not need_arg("some text"):
                return 2
            out("added" if history.add(arg) else "skipped (empty, too long or looks like a password)")  # type: ignore[arg-type]
        elif action == "clear":
            out(f"removed {history.clear()} entries (pinned entries kept)")
        elif action == "watch":
            if backend is None:
                raise ClipboardError("no clipboard backend")
            mon = Monitor(backend, history)
            out("watching the clipboard, Ctrl+C to stop")
            try:
                while True:
                    if mon.poll_once():
                        out("+ " + history.entries()[0].preview(60) if not history.entries()[0].pinned
                            else "+ (pinned entry updated)")
                    time.sleep(0.5)
            except KeyboardInterrupt:
                out("stopped")
        else:
            out(f"error: unknown command {action!r}")
            return 2
    except IndexError as exc:
        out(f"error: {exc}")
        return 1
    except ClipboardError as exc:
        out(f"error: {exc}")
        return 1
    return 0
