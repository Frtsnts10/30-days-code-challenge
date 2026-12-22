# 📋 Clipboard History Manager — Day 25 / 30

A cross-platform (Windows / macOS / Linux) clipboard history manager that lives in the system tray. It records what you copy, lets you re-copy any recent entry from the tray menu, pin favourites, search, and pause monitoring. A headless `--cli` mode works over SSH or without a desktop.

- Dedupe (re-copying text moves it to the top), size cap (oldest *unpinned* entries are evicted), pin/unpin, case-insensitive search
- Privacy guards: ignores empty text, text over `--max-len`, and password-looking strings (one token with upper + lower + digit + symbol); history file is written atomically with `0600` permissions
- Pure-Python core with a swappable clipboard backend, unit-tested with a fake in-memory clipboard
- Tray UI (pystray + Pillow-drawn icon); optional Tk search popup, only offered when `tkinter` is installed

## Prerequisites

- Python 3.9+
- Linux only: a clipboard tool (`sudo apt install xclip` or `xsel` on X11, `wl-clipboard` on Wayland) and a desktop with a system tray (on GNOME install the AppIndicator extension). For the search popup: `sudo apt install python3-tk`

## Clone & install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day25-clipboard-history
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## Run

```bash
python -m clipboard_history                 # tray app (history saved to ~/.clipboard_history.json)
python -m clipboard_history --no-persist    # tray app, memory only
```

Tray menu: **Recent** (click an entry to re-copy it; also the default left-click action) · **Pin / Unpin** · **Search…** (Tk popup, only if tkinter exists) · **Pause monitoring** · **Clear (keep pinned)** · **Quit**.

Options: `--file PATH` (or env `CLIPHIST_FILE`), `--max-size N` (50), `--max-len N` (10000), `--menu-size N` (10), `--allow-sensitive`.

### Headless CLI

```
python -m clipboard_history --cli list | search TEXT | copy N | pin N | add TEXT | clear | watch
```

`watch` polls the clipboard in the foreground and records changes (use it instead of the tray on a headless box). Example session:

```
$ python -m clipboard_history --cli add hello world
added
$ python -m clipboard_history --cli add Tr0ub4dor&3x
skipped (empty, too long or looks like a password)
$ python -m clipboard_history --cli add second note
added
$ python -m clipboard_history --cli list
  1.    second note
  2.    hello world
$ python -m clipboard_history --cli search HELLO
  2.    hello world
$ python -m clipboard_history --cli pin 2
pinned
$ python -m clipboard_history --cli list
  1. 📌 hello world
  2.    second note
$ python -m clipboard_history --cli copy 99
error: no entry #99 (history has 2)
$ python -m clipboard_history --cli clear
removed 1 entries (pinned entries kept)
```

Entry numbers are the ones shown by `list` (pinned first, then newest first).

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q        # 16 tests, no display or clipboard needed
```

## Structure

```
day25-clipboard-history/
├── clipboard_history/
│   ├── core.py        # History store, backends (pyperclip + in-memory fake), Monitor
│   ├── cli.py         # headless commands
│   ├── tray.py        # pystray menu + generated icon
│   ├── picker.py      # optional Tk search popup
│   └── __main__.py    # argument parsing / entry point
├── tests/test_core.py
├── requirements.txt
├── requirements-dev.txt
└── README.md
```

## Notes

- The password guard is a heuristic; treat the history file as sensitive, and use *Pause monitoring* when handling secrets.
- Only text is recorded (no images/files).

## License

MIT — see [../LICENSE](../LICENSE).
