"""Download engine built on yt-dlp's Python API."""
from __future__ import annotations

import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from .errors import Failure, classify
from .utils import build_ydl_options

try:  # pragma: no cover - exercised implicitly
    import yt_dlp
    from yt_dlp.utils import DownloadError
except ImportError:  # pragma: no cover
    yt_dlp = None
    DownloadError = Exception


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


class _QuietLogger:
    """Swallow yt-dlp's own console output; we print friendly messages instead."""

    def debug(self, msg): pass
    def info(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass


@dataclass
class Result:
    url: str
    ok: bool = False
    title: str = ""
    files: list[str] = field(default_factory=list)
    failure: Failure | None = None
    skipped: bool = False          # already in the archive / on disk
    attempts: int = 1
    seconds: float = 0.0


@dataclass
class Settings:
    output_dir: Path
    template: str
    audio: str | None = None
    quality: int | None = None
    cookies: Path | None = None
    browser: str | None = None
    archive: Path | None = None
    proxy: str | None = None
    retries: int = 5
    sleep: float = 0.0
    playlist: bool = False
    subtitles: bool = False
    attempts: int = 3        # whole-download retries for transient failures


ProgressCb = Callable[[dict], None]


class Downloader:
    def __init__(self, settings: Settings, on_progress: ProgressCb | None = None):
        if yt_dlp is None:
            raise RuntimeError("yt-dlp is not installed. Run: pip install -r requirements.txt")
        self.s = settings
        self.on_progress = on_progress or (lambda d: None)
        self.ffmpeg_ok = ffmpeg_available()

    def _options(self, files: list[str]) -> dict:
        def hook(d: dict) -> None:
            if d.get("status") == "finished" and d.get("filename"):
                files.append(d["filename"])
            self.on_progress(d)

        def post_hook(d: dict) -> None:
            info = d.get("info_dict") or {}
            path = info.get("filepath")
            if d.get("status") == "finished" and path:
                files.append(path)

        o = build_ydl_options(
            output_dir=self.s.output_dir, template=self.s.template, audio=self.s.audio,
            quality=self.s.quality, cookies=self.s.cookies, browser=self.s.browser,
            archive=self.s.archive, proxy=self.s.proxy, retries=self.s.retries, sleep=self.s.sleep,
            playlist=self.s.playlist, subtitles=self.s.subtitles, hooks=[hook],
            ffmpeg_ok=self.ffmpeg_ok)
        o["postprocessor_hooks"] = [post_hook]
        o["logger"] = _QuietLogger()
        return o

    def probe(self, url: str) -> dict:
        """Fetch metadata without downloading. Raises DownloadError."""
        opts = {"logger": _QuietLogger(), "quiet": True, "no_warnings": True, "noplaylist": not self.s.playlist,
                "skip_download": True, "socket_timeout": 20, "extract_flat": "in_playlist"}
        if self.s.cookies:
            opts["cookiefile"] = str(self.s.cookies)
        if self.s.browser:
            opts["cookiesfrombrowser"] = (self.s.browser,)
        if self.s.proxy:
            opts["proxy"] = self.s.proxy
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=False)

    def download(self, url: str) -> Result:
        """Download one URL, retrying transient failures. Never raises for site errors."""
        res = Result(url=url)
        start = time.monotonic()
        try:
            self.s.output_dir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            res.failure = classify(f"permission denied: {exc}")
            return res
        for attempt in range(1, max(1, self.s.attempts) + 1):
            res.attempts = attempt
            files: list[str] = []
            try:
                with yt_dlp.YoutubeDL(self._options(files)) as ydl:
                    info = ydl.extract_info(url, download=True)
                if info is None:      # filtered out by the download archive
                    res.ok = res.skipped = True
                    break
                res.title = info.get("title") or (info.get("entries") and info.get("playlist_title")) or url
                res.files = list(dict.fromkeys(files))
                res.skipped = not res.files
                res.ok = True
                break
            except DownloadError as exc:
                res.failure = classify(exc)
            except KeyboardInterrupt:
                raise
            except OSError as exc:
                res.failure = classify(f"{exc} errno {getattr(exc, 'errno', '')}")
            except Exception as exc:  # defensive: extractor bugs must not kill a batch
                res.failure = classify(exc)
            if not res.failure.retryable or attempt >= self.s.attempts:
                break
            time.sleep(min(2 ** attempt, 15))
        res.seconds = time.monotonic() - start
        return res
