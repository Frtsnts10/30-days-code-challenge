"""Translate raw yt-dlp error messages into friendly, actionable ones."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Failure:
    """A classified download failure."""

    kind: str          # machine readable category
    message: str       # friendly explanation
    hint: str = ""     # what the user can try next
    retryable: bool = False


# (kind, substrings that identify it, message, hint, retryable). Order matters.
_RULES = [
    ("age", ("sign in to confirm your age", "confirm your age", "age-restricted", "age restricted", "inappropriate for some users"),
     "This video is age-restricted.",
     "Retry while logged in: --cookies-from-browser chrome.", False),
    ("private", ("private video", "this video is private", "private account", "login required",
                 "sign in to confirm you", "please log in", "requires authentication",
                 "this content is only available for registered users"),
     "This video is private or requires a login.",
     "Export your browser cookies and retry with --cookies-from-browser firefox "
     "(or --cookies cookies.txt).", False),
    ("members", ("members-only", "members only", "join this channel", "premium", "subscribers only",
                 "available to this channel's members"),
     "This video is for members / paying subscribers only.",
     "Log in with an account that has access and pass --cookies-from-browser.", False),
    ("geo", ("not available in your country", "geo restricted", "geo-restricted",
             "blocked it in your country", "uploader has not made this video available in your country"),
     "This video is blocked in your country.",
     "Try again through a VPN/proxy with --proxy http://host:port.", False),
    ("removed", ("video unavailable", "has been removed", "no longer available", "account has been terminated",
                 "this video has been deleted", "does not exist", "video is unavailable", "copyright"),
     "This video is unavailable (removed, deleted or blocked by the owner).", "", False),
    ("live", ("live event will begin", "premieres in", "this live event", "is upcoming", "will begin in"),
     "This is a scheduled live stream / premiere that has not started yet.",
     "Run again once it has started.", False),
    ("unsupported", ("unsupported url", "no suitable extractor", "is not a valid url"),
     "This URL is not supported or is not a media page.",
     "Check the link, or run `yt-dlp --list-extractors` for supported sites.", False),
    ("ffmpeg", ("ffmpeg is not installed", "ffprobe", "ffmpeg not found", "postprocessing"),
     "FFmpeg is required for this operation but was not found.",
     "Install it (apt install ffmpeg / brew install ffmpeg / winget install ffmpeg).", False),
    ("format", ("requested format is not available", "no video formats found"),
     "The requested quality/format is not available for this video.",
     "Use --list-formats style options: try a lower --quality or omit it.", False),
    ("notfound", ("http error 404", "404: not found", "404: file not found", "http error 410"),
     "Page not found (HTTP 404/410) - the link is wrong or the video was deleted.",
     "Double-check the URL.", False),
    ("denied", ("http error 403", "403: forbidden", "http error 401"),
     "Access denied by the server (HTTP 401/403).",
     "The video may be private or protected - try --cookies-from-browser.", False),
    ("rate", ("http error 429", "too many requests"),
     "The site is rate-limiting requests (HTTP 429).", "Wait a few minutes or use --sleep 5.", True),
    ("network", ("timed out", "timeout", "connection reset", "connection refused", "temporary failure",
                 "name or service not known", "getaddrinfo", "network is unreachable", "unable to download webpage: <urlopen",
                 "ssl", "remote end closed", "incompleteread", "http error 5", "urlopen error"),
     "Network problem while talking to the server.", "Check your connection and try again.", True),
    ("disk", ("no space left", "permission denied", "read-only file system", "errno 13", "errno 28"),
     "Could not write to the output folder.", "Check free disk space and folder permissions.", False),
]


def classify(error: BaseException | str) -> Failure:
    """Map an exception (or text) to a :class:`Failure`."""
    raw = str(error)
    text = raw.lower()
    for kind, needles, message, hint, retryable in _RULES:
        if any(n in text for n in needles):
            return Failure(kind, message, hint, retryable)
    # Strip yt-dlp's colour codes / "ERROR:" prefix for display.
    clean = raw.replace("ERROR:", "").strip()
    clean = " ".join(clean.split())
    return Failure("unknown", clean[:300] or "Unknown error.",
                   "Update yt-dlp (pip install -U yt-dlp) - sites change often.", False)
