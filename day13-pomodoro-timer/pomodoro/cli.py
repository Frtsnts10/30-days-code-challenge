"""Command line interface and the animated countdown."""

from __future__ import annotations

import argparse
import os
import sys
import time

from . import __version__, core, notify

SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
CLEAR = "\r\033[K"
COLORS = {core.WORK: "31", core.SHORT: "32", core.LONG: "36"}  # red / green / cyan
ICONS = {core.WORK: "🍅", core.SHORT: "☕", core.LONG: "🌴"}


class Style:
    def __init__(self, enabled: bool):
        self.on = enabled

    def __call__(self, code: str, text: str) -> str:
        return f"\033[{code}m{text}\033[0m" if self.on else text


def positive(value: str) -> float:
    try:
        number = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError(f"'{value}' is not a number")
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than 0")
    return number


def positive_int(value: str) -> int:
    number = positive(value)
    if number != int(number):
        raise argparse.ArgumentTypeError("must be a whole number")
    return int(number)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="pomodoro", description="Pomodoro timer with an animated terminal countdown.")
    p.add_argument("task", nargs="*", help="what you are working on (shown in the header)")
    p.add_argument("-w", "--work", type=positive, default=25, metavar="MIN", help="focus length in minutes (default 25)")
    p.add_argument("-s", "--short", type=positive, default=5, metavar="MIN", help="short break in minutes (default 5)")
    p.add_argument("-l", "--long", type=positive, default=15, metavar="MIN", help="long break in minutes (default 15)")
    p.add_argument("-n", "--sessions", type=positive_int, default=4, metavar="N", help="focus sessions to run (default 4)")
    p.add_argument("--long-every", type=positive_int, default=4, metavar="N", help="long break after every N sessions (default 4)")
    p.add_argument("--no-sound", action="store_true", help="disable the sound")
    p.add_argument("--no-notify", action="store_true", help="disable desktop notifications")
    p.add_argument("--no-color", action="store_true", help="disable colours")
    p.add_argument("--auto", action="store_true", help="start the next phase without waiting for Enter")
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    return p


def alert(args, title: str, message: str, out) -> None:
    if not args.no_notify:
        notify.desktop(title, message)
    if not args.no_sound:
        notify.sound(out)


def countdown(phase: core.Phase, total: int, args, style: Style, out, clock=time.monotonic, sleep=time.sleep) -> str:
    """Run one phase. Returns 'done', 'skip' or 'quit'. Ctrl+C pauses the timer."""
    interactive = out.isatty()
    color = COLORS[phase.kind]
    header = f"{ICONS[phase.kind]}  {phase.label}  ({phase.index}/{total})"
    out.write(style("1;" + color, header) + "\n")
    deadline = clock() + phase.seconds
    last_plain = -1
    frame = 0
    while True:
        try:
            remaining = deadline - clock()
            if remaining <= 0:
                break
            if interactive:
                filled, empty = core.progress_bar(1 - remaining / phase.seconds)
                line = f"{SPINNER[frame % len(SPINNER)]} {style(color, filled)}{style('90', empty)}  {style('1', core.fmt_clock(remaining))}  {style('90', '(Ctrl+C = pause)')}"
                out.write(CLEAR + line)
                out.flush()
                frame += 1
                sleep(0.1)
            else:  # piped output: one line every 30s instead of control codes
                if int(remaining) // 30 != last_plain:
                    last_plain = int(remaining) // 30
                    out.write(f"  {core.fmt_clock(remaining)} left\n")
                    out.flush()
                sleep(1)
        except KeyboardInterrupt:
            paused_at = clock()
            if not interactive:
                return "quit"
            out.write(CLEAR + style("33", "⏸  Paused") + " — [Enter] resume, [s] skip phase, [q] quit: ")
            out.flush()
            try:
                answer = input().strip().lower()
            except (EOFError, KeyboardInterrupt):
                answer = "q"
            if answer.startswith("q"):
                out.write("\n")
                return "quit"
            if answer.startswith("s"):
                return "skip"
            deadline += clock() - paused_at  # paused time does not count
    if interactive:
        out.write(CLEAR)
    out.write(style(color, f"✔ {phase.label} finished") + "\n")
    return "done"


def main(argv=None, out=None) -> int:
    args = build_parser().parse_args(argv)
    out = out or sys.stdout
    style = Style(out.isatty() and not args.no_color and "NO_COLOR" not in os.environ)
    try:
        phases = core.build_schedule(args.work, args.short, args.long, args.sessions, args.long_every)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    task = " ".join(args.task)
    total_focus = sum(p.seconds for p in phases if p.kind == core.WORK)
    out.write(style("1", f"🍅 Pomodoro — {task or 'focus time'}") + "\n")
    out.write(style("90", f"{args.sessions} session(s), {core.fmt_duration(total_focus)} of focus planned\n\n"))

    focused = completed = 0
    started = time.monotonic()
    for pos, phase in enumerate(phases):
        result = countdown(phase, args.sessions, args, style, out)
        if result == "quit":
            break
        if phase.kind == core.WORK:
            completed += 1
            focused += phase.seconds
        nxt = phases[pos + 1] if pos + 1 < len(phases) else None
        if nxt:
            msg = f"{phase.label} done. Next: {nxt.label} ({core.fmt_duration(nxt.seconds)})."
        else:
            msg = "All sessions complete. Great work!"
        alert(args, "Pomodoro", msg, out)
        if nxt and not args.auto and out.isatty():
            try:
                input(style("90", f"  Press Enter to start {nxt.label.lower()}… "))
            except (EOFError, KeyboardInterrupt):
                out.write("\n")
                break
        out.write("\n")

    out.write(style("1", "Summary") + "\n")
    out.write(f"  Focus sessions completed: {completed}/{args.sessions}\n")
    out.write(f"  Focused time: {core.fmt_duration(focused)}\n")
    out.write(f"  Wall-clock time: {core.fmt_duration(time.monotonic() - started)}\n")
    return 0 if completed == args.sessions else 130


if __name__ == "__main__":
    sys.exit(main())
