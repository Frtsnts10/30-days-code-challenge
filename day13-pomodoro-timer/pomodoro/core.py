"""Pure logic: schedule building, formatting and the progress bar (no I/O)."""

from __future__ import annotations

from dataclasses import dataclass

WORK, SHORT, LONG = "work", "short", "long"
LABELS = {WORK: "Focus", SHORT: "Short break", LONG: "Long break"}


@dataclass(frozen=True)
class Phase:
    kind: str
    seconds: int
    index: int  # which focus session this phase belongs to (1-based)

    @property
    def label(self) -> str:
        return LABELS[self.kind]


def build_schedule(work: float, short: float, long: float, sessions: int, long_every: int) -> list[Phase]:
    """Focus/break phases; the last focus session is not followed by a break."""
    if sessions < 1 or long_every < 1:
        raise ValueError("sessions and long-every must be at least 1")
    if min(work, short, long) <= 0:
        raise ValueError("durations must be greater than 0")
    phases: list[Phase] = []
    for i in range(1, sessions + 1):
        phases.append(Phase(WORK, round(work * 60), i))
        if i == sessions:
            break
        is_long = i % long_every == 0
        phases.append(Phase(LONG if is_long else SHORT, round((long if is_long else short) * 60), i))
    return phases


def fmt_clock(seconds: float) -> str:
    s = max(0, int(seconds + 0.999))  # round up so 0:00 only shows when really done
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def fmt_duration(seconds: float) -> str:
    s = int(seconds)
    h, rem = divmod(s, 3600)
    m = rem // 60
    return f"{h}h {m:02d}m" if h else f"{m}m {rem % 60:02d}s"


def progress_bar(fraction: float, width: int = 30) -> tuple[str, str]:
    """Return (filled, empty) pieces of a bar; fraction is clamped to 0..1."""
    fraction = min(1.0, max(0.0, fraction))
    filled = int(round(fraction * width))
    return "█" * filled, "░" * (width - filled)
