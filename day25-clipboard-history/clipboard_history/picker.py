"""Small Tk popup with a search box. Imported only when tkinter is available."""
from __future__ import annotations

from .core import ClipboardBackend, History

try:
    import tkinter as tk
    from tkinter import ttk
    TK_AVAILABLE = True
except ImportError:  # e.g. minimal Linux Python without python3-tk
    TK_AVAILABLE = False


def show(history: History, backend: ClipboardBackend) -> None:
    if not TK_AVAILABLE:
        raise RuntimeError("tkinter is not available")
    root = tk.Tk()
    root.title("Clipboard History")
    root.geometry("460x340")
    query = tk.StringVar()
    box = ttk.Entry(root, textvariable=query)
    box.pack(fill="x", padx=6, pady=6)
    lst = tk.Listbox(root, activestyle="dotbox")
    lst.pack(fill="both", expand=True, padx=6, pady=(0, 6))
    shown = []

    def refresh(*_):
        shown.clear()
        shown.extend(history.search(query.get()))
        lst.delete(0, "end")
        for e in shown:
            lst.insert("end", ("📌 " if e.pinned else "") + e.preview(70))
        if shown:
            lst.selection_set(0)

    def choose(_=None):
        sel = lst.curselection()
        if sel:
            backend.set(shown[sel[0]].text)
            root.destroy()

    query.trace_add("write", refresh)
    lst.bind("<Double-Button-1>", choose)
    root.bind("<Return>", choose)
    root.bind("<Escape>", lambda _e: root.destroy())
    box.bind("<Down>", lambda _e: lst.focus_set())
    refresh()
    box.focus_set()
    root.mainloop()
