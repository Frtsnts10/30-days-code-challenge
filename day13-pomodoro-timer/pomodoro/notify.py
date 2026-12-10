"""Sound and desktop notifications with graceful fallbacks (never raises)."""

from __future__ import annotations

import shutil
import subprocess
import sys

TIMEOUT = 5


def _run(cmd: list[str]) -> bool:
    try:
        return subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=TIMEOUT).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def desktop(title: str, message: str) -> bool:
    """Try the native notifier of the current OS. Returns True if one worked."""
    if sys.platform == "darwin" and shutil.which("osascript"):
        safe = lambda t: t.replace("\\", "\\\\").replace('"', '\\"')
        return _run(["osascript", "-e", f'display notification "{safe(message)}" with title "{safe(title)}"'])
    if shutil.which("notify-send"):
        return _run(["notify-send", "-a", "Pomodoro", title, message])
    if sys.platform.startswith("win") and shutil.which("powershell"):
        script = (
            "[reflection.assembly]::LoadWithPartialName('System.Windows.Forms')|Out-Null;"
            "$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[System.Drawing.SystemIcons]::Information;"
            f"$n.Visible=$true;$n.ShowBalloonTip(5000,'{title}','{message}','Info');Start-Sleep 6;$n.Dispose()"
        )
        return _run(["powershell", "-NoProfile", "-Command", script])
    return False


def sound(stream=sys.stdout) -> None:
    """Play a system sound if possible; always fall back to the terminal bell."""
    players = [
        ("afplay", ["/System/Library/Sounds/Glass.aiff"]),
        ("paplay", ["/usr/share/sounds/freedesktop/stereo/complete.oga"]),
        ("canberra-gtk-play", ["-i", "complete"]),
    ]
    for exe, args in players:
        if shutil.which(exe) and _run([exe, *args]):
            return
    for _ in range(3):
        stream.write("\a")
        stream.flush()
