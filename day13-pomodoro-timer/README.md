# 🍅 Pomodoro Timer CLI — Day 13 / 30

A dependency-free Pomodoro timer for the terminal: animated spinner and progress bar, coloured phases, sound plus desktop notifications, and pause/skip/quit controls. Python standard library only.

## Features

- Focus / short break / long break cycle, fully configurable
- Live countdown with spinner, progress bar and colours (red = focus, green = short break, cyan = long break)
- `Ctrl+C` pauses (paused time is not counted): Enter = resume, `s` = skip phase, `q` = quit
- Desktop notification (macOS `osascript`, Linux `notify-send`, Windows PowerShell) and sound (`afplay`/`paplay`/`canberra-gtk-play`, terminal bell as fallback) — missing tools never crash the timer
- Piped/non-TTY output prints plain lines instead of control codes; `NO_COLOR` is respected
- Summary of completed sessions and focused time

## Prerequisites

Python 3.9+ (no packages to install). Optional: `notify-send` on Linux for desktop notifications.

## Usage

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day13-pomodoro-timer

python3 -m pomodoro "Write report"                 # classic 25/5/15, 4 sessions
python3 -m pomodoro -w 50 -s 10 -l 30 -n 3 --auto  # custom lengths, no Enter between phases
python3 -m pomodoro -w 0.05 -n 2 --no-sound        # 3-second sessions for a quick demo
```

Options: `-w/--work`, `-s/--short`, `-l/--long` (minutes, decimals allowed), `-n/--sessions`, `--long-every`, `--auto`, `--no-sound`, `--no-notify`, `--no-color`, `--version`.

Example output:

```
🍅 Pomodoro — Write docs
2 session(s), 0m 04s of focus planned

🍅  Focus  (1/2)
⠇ ███████████████████░░░░░░░░░░░  00:01  (Ctrl+C = pause)
✔ Focus finished
...
Summary
  Focus sessions completed: 2/2
  Focused time: 0m 04s
```

Exit codes: `0` all sessions completed, `130` stopped early, `2` invalid arguments.

## Tests

```bash
python3 -m unittest discover -s tests
```

## Structure

```
day13-pomodoro-timer/
├── pomodoro/
│   ├── core.py     # schedule, formatting, progress bar (pure logic)
│   ├── notify.py   # sound + desktop notifications with fallbacks
│   ├── cli.py      # argument parsing, animated countdown, pause handling
│   └── __main__.py
├── tests/test_pomodoro.py
└── README.md
```

## License

See [../LICENSE](../LICENSE) (MIT).
