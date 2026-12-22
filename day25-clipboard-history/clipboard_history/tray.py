"""System-tray front end (pystray + Pillow)."""
from __future__ import annotations

import subprocess
import sys
import threading

from .core import ClipboardBackend, ClipboardError, History, Monitor
from .picker import TK_AVAILABLE


def make_icon_image(size: int = 64):
    from PIL import Image, ImageDraw
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = size / 64
    d.rounded_rectangle([10 * s, 8 * s, 54 * s, 60 * s], radius=6 * s, fill=(52, 120, 220, 255))
    d.rounded_rectangle([20 * s, 3 * s, 44 * s, 18 * s], radius=4 * s, fill=(230, 230, 230, 255))
    for y in (28, 38, 48):
        d.rectangle([18 * s, y * s, 46 * s, (y + 4) * s], fill=(255, 255, 255, 255))
    return img


def run(history: History, backend: ClipboardBackend, shown: int = 10,
        interval: float = 0.5, picker_args: list[str] | None = None) -> None:
    import pystray
    from pystray import Menu, MenuItem as Item

    mon = Monitor(backend, history)
    stop = threading.Event()
    lock = threading.Lock()

    def copy_item(entry):
        def handler(icon, item):
            with lock:
                try:
                    mon.copy(entry.text)
                except ClipboardError as exc:
                    icon.notify(str(exc), "Clipboard History")
                icon.update_menu()
        return handler

    def pin_item(index):
        def handler(icon, item):
            with lock:
                history.toggle_pin(index)
            icon.update_menu()
        return handler

    def clear(icon, item):
        with lock:
            history.clear()
        icon.update_menu()

    def toggle_pause(icon, item):
        mon.paused = not mon.paused
        icon.update_menu()

    def quit_(icon, item):
        stop.set()
        icon.stop()

    def open_picker(icon, item):
        subprocess.Popen([sys.executable, "-m", "clipboard_history", *(picker_args or []), "--picker"])

    def entries_menu():
        with lock:
            items = history.entries()[:shown]
        if not items:
            yield Item("(history is empty)", None, enabled=False)
        for e in items:
            yield Item(("📌 " if e.pinned else "") + e.preview(40).replace("&", "&&"), copy_item(e))

    def pin_menu():
        with lock:
            items = history.entries()[:shown]
        for i, e in enumerate(items):
            yield Item(("Unpin: " if e.pinned else "Pin: ") + e.preview(30).replace("&", "&&"), pin_item(i))

    menu_items = [Item("Recent", Menu(entries_menu), default=True)]
    menu_items.append(Item("Pin / Unpin", Menu(pin_menu)))
    if TK_AVAILABLE and history.path:
        menu_items.append(Item("Search…", open_picker))
    menu_items += [
        Menu.SEPARATOR,
        Item("Pause monitoring", toggle_pause, checked=lambda item: mon.paused),
        Item("Clear (keep pinned)", clear),
        Item("Quit", quit_),
    ]
    icon = pystray.Icon("clipboard-history", make_icon_image(), "Clipboard History", Menu(*menu_items))

    def watcher():
        while not stop.is_set():
            try:
                with lock:
                    changed = mon.poll_once()
                if changed:
                    icon.update_menu()
            except ClipboardError:
                pass  # clipboard momentarily unavailable; retry next tick
            stop.wait(interval)

    def setup(icon):
        icon.visible = True
        threading.Thread(target=watcher, daemon=True).start()

    icon.run(setup)
