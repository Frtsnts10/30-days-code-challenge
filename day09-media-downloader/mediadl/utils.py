"""Small pure helpers: URL handling, batch files, formatting, option building."""
from __future__ import annotations

import re
from pathlib import Path
from typing import Iterable
from urllib.parse import urlparse

DEFAULT_TEMPLATE = "%(uploader|Unknown)s/%(title).150B [%(id)s].%(ext)s"
PLAYLIST_TEMPLATE = ("%(playlist_title|Singles)s/%(playlist_index|0)03d - "
                     "%(title).150B [%(id)s].%(ext)s")
AUDIO_FORMATS = ("mp3", "m4a", "opus", "flac", "wav", "aac", "vorbis")
BROWSERS = ("brave", "chrome", "chromium", "edge", "firefox", "opera", "safari", "vivaldi", "whale")


def normalize_url(raw: str) -> str | None:
    """Return a clean http(s) URL, or None if ``raw`` is not usable.

    A bare ``www.example.com/x`` gets ``https://`` prepended.
    """
    raw = raw.strip().strip("<>\"'")
    if not raw or any(c.isspace() for c in raw):
        return None
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", raw):
        raw = "https://" + raw
    parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or "." not in parsed.netloc.split(":")[0] \
            and parsed.netloc.split(":")[0] != "localhost":
        return None
    return raw


def read_batch_file(path: Path) -> list[str]:
    """Read URLs from a text file (one per line, ``#`` comments allowed)."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        raise ValueError(f"Batch file not found: {path}") from None
    except (OSError, UnicodeDecodeError) as exc:
        raise ValueError(f"Cannot read batch file {path}: {exc}") from None
    urls = []
    for line in text.splitlines():
        line = line.split(" #")[0].strip()
        if line and not line.startswith("#"):
            urls.append(line)
    return urls


def collect_urls(cli_urls: Iterable[str], batch_file: Path | None = None) -> tuple[list[str], list[str]]:
    """Merge URLs from args and batch file. Returns (valid_unique, invalid)."""
    raw = list(cli_urls)
    if batch_file is not None:
        raw.extend(read_batch_file(batch_file))
    valid, invalid, seen = [], [], set()
    for item in raw:
        url = normalize_url(item)
        if url is None:
            invalid.append(item)
        elif url not in seen:
            seen.add(url)
            valid.append(url)
    return valid, invalid


def human_size(num: float | None) -> str:
    if not num:
        return "?"
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if num < 1024 or unit == "TiB":
            return f"{num:.0f} {unit}" if unit == "B" else f"{num:.1f} {unit}"
        num /= 1024
    return "?"


def human_duration(seconds: float | None) -> str:
    if not seconds:
        return "--:--"
    seconds = int(seconds)
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def video_format_selector(quality: int | None) -> str:
    """yt-dlp format string for a maximum height (None = best)."""
    if quality is None:
        return "bv*+ba/b"
    return f"bv*[height<={quality}]+ba/b[height<={quality}]/b"


def build_ydl_options(*, output_dir: Path, template: str, audio: str | None, quality: int | None,
                      cookies: Path | None, browser: str | None, archive: Path | None,
                      proxy: str | None, retries: int, sleep: float, playlist: bool,
                      subtitles: bool, hooks: list, ffmpeg_ok: bool) -> dict:
    """Assemble the options dict handed to ``yt_dlp.YoutubeDL``."""
    opts: dict = {
        "outtmpl": str(output_dir / template),
        "restrictfilenames": False,
        "windowsfilenames": True,        # strip characters that are illegal on Windows
        "noplaylist": not playlist,
        "ignoreerrors": False,
        "retries": retries,
        "fragment_retries": retries,
        "socket_timeout": 20,
        "sleep_interval": sleep,
        "continuedl": True,
        "noprogress": True,
        "quiet": True,
        "no_warnings": True,
        "progress_hooks": hooks,
        "overwrites": False,
    }
    if audio:
        opts["format"] = "bestaudio/best"
        opts["postprocessors"] = [{"key": "FFmpegExtractAudio", "preferredcodec": audio,
                                   "preferredquality": "192"}]
    else:
        opts["format"] = video_format_selector(quality) if ffmpeg_ok else (
            f"b[height<={quality}]/b" if quality else "b")
        if ffmpeg_ok:
            opts["merge_output_format"] = "mp4"
    if ffmpeg_ok:
        opts["postprocessors"] = opts.get("postprocessors", []) + [
            {"key": "FFmpegMetadata", "add_metadata": True}]
    if subtitles:
        opts.update({"writesubtitles": True, "writeautomaticsub": True,
                     "subtitleslangs": ["en.*", "id"]})
        if ffmpeg_ok and not audio:
            opts["postprocessors"].append({"key": "FFmpegEmbedSubtitle"})
    if cookies:
        opts["cookiefile"] = str(cookies)
    if browser:
        opts["cookiesfrombrowser"] = (browser,)
    if archive:
        opts["download_archive"] = str(archive)
    if proxy:
        opts["proxy"] = proxy
    return opts
