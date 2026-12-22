from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from . import cli
from .core import DEFAULT_FILE, ClipboardError, History, PyperclipBackend

CMDS = ["list", "search", "copy", "pin", "add", "clear", "watch"]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="clipboard_history", description="Clipboard history manager (tray app + CLI).")
    p.add_argument("--cli", nargs="+", metavar=("CMD", "ARG"),
                   help=f"headless mode: one of {', '.join(CMDS)} (e.g. --cli search foo, --cli copy 2)")
    p.add_argument("--file", default=os.environ.get("CLIPHIST_FILE", str(DEFAULT_FILE)),
                   help="history JSON file (default: ~/.clipboard_history.json)")
    p.add_argument("--no-persist", action="store_true", help="tray: keep history in memory only")
    p.add_argument("--max-size", type=int, default=50, help="max unpinned entries (default 50)")
    p.add_argument("--max-len", type=int, default=10_000, help="skip text longer than this (default 10000)")
    p.add_argument("--allow-sensitive", action="store_true", help="also record password-looking text")
    p.add_argument("--menu-size", type=int, default=10, help="entries shown in the tray menu")
    p.add_argument("--picker", action="store_true", help="open the Tk search popup (used by the tray)")
    a = p.parse_args(argv)

    try:
        history = History(a.max_size, a.max_len, not a.allow_sensitive,
                          None if a.no_persist and not a.cli else Path(a.file))
    except ValueError as exc:
        p.error(str(exc))

    if a.cli:
        cmd, arg = a.cli[0], " ".join(a.cli[1:]) or None
        backend = None
        if cmd in ("copy", "watch"):
            try:
                backend = PyperclipBackend()
            except ClipboardError as exc:
                print(f"error: {exc}")
                return 1
        return cli.run(cmd, arg, history, backend)

    try:
        backend = PyperclipBackend()
        if a.picker:
            from . import picker
            if not picker.TK_AVAILABLE:
                print("error: tkinter is not installed; the search popup is unavailable")
                return 1
            picker.show(history, backend)
            return 0
        from . import tray
        extra = ["--file", a.file]
        tray.run(history, backend, a.menu_size, picker_args=None if a.no_persist else extra)
    except ClipboardError as exc:
        print(f"error: {exc}")
        return 1
    except ImportError as exc:
        print(f"error: missing dependency ({exc}). Run: pip install -r requirements.txt")
        return 1
    except Exception as exc:  # tray backends raise assorted errors on headless systems
        print(f"error: could not start the tray icon: {exc}\nTry the headless mode: --cli list")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
