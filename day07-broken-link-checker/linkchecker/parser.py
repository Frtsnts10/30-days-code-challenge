"""HTML link extraction and URL helpers."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional
from urllib.parse import urldefrag, urljoin, urlparse

from bs4 import BeautifulSoup

SKIP_SCHEMES = ("mailto:", "tel:", "javascript:", "data:", "sms:", "ftp:", "file:", "blob:", "about:")


@dataclass(frozen=True)
class Link:
    url: str
    text: str
    tag: str  # a / img / script / link


def normalize_start_url(raw: str) -> str:
    """Add a scheme when missing and validate the result."""
    raw = (raw or "").strip()
    if not raw:
        raise ValueError("URL is empty")
    if "://" not in raw:
        raw = "https://" + raw
    parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"'{raw}' is not a valid http(s) URL")
    return clean_url(raw)


def clean_url(url: str) -> str:
    """Drop the #fragment and give the URL a canonical path."""
    url, _ = urldefrag(url.strip())
    parsed = urlparse(url)
    if parsed.scheme in ("http", "https") and not parsed.path:
        url = parsed._replace(path="/").geturl()
    return url


def host_key(url: str) -> str:
    """Host used for same-site comparison (case-insensitive, ignores 'www.')."""
    host = (urlparse(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def is_internal(url: str, root: str) -> bool:
    return host_key(url) == host_key(root)


def extract_links(html: str, page_url: str, include_assets: bool = False) -> List[Link]:
    """Return every checkable link on a page, resolved to absolute URLs."""
    soup = BeautifulSoup(html, "html.parser")
    base = page_url
    base_tag = soup.find("base", href=True)
    if base_tag:
        base = urljoin(page_url, base_tag["href"].strip())

    targets = [("a", "href")]
    if include_assets:
        targets += [("img", "src"), ("script", "src"), ("link", "href"), ("source", "src"), ("iframe", "src")]

    links: List[Link] = []
    seen = set()
    for tag_name, attr in targets:
        for el in soup.find_all(tag_name):
            raw = el.get(attr)
            if not raw or not isinstance(raw, str):
                continue
            raw = raw.strip()
            if not raw or raw.startswith("#") or raw.lower().startswith(SKIP_SCHEMES):
                continue
            try:
                absolute = clean_url(urljoin(base, raw))
            except ValueError:
                continue
            if urlparse(absolute).scheme not in ("http", "https"):
                continue
            key = (absolute, tag_name)
            if key in seen:
                continue
            seen.add(key)
            text = " ".join(el.get_text(" ", strip=True).split()) if tag_name == "a" else (el.get("alt") or "")
            if tag_name == "a" and not text:
                img = el.find("img")
                text = f"[image] {img.get('alt', '')}".strip() if img else ""
            links.append(Link(absolute, text[:120], tag_name))
    return links


def robots_disallowed(robots_txt: str, user_agent: str = "*") -> List[str]:
    """Very small robots.txt parser: Disallow paths that apply to every agent."""
    rules: List[str] = []
    applies = False
    for line in robots_txt.splitlines():
        line = line.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, value = (p.strip() for p in line.split(":", 1))
        key = key.lower()
        if key == "user-agent":
            applies = value == "*" or value.lower() in user_agent.lower()
        elif key == "disallow" and applies and value:
            rules.append(value)
    return rules


def path_allowed(url: str, disallowed: List[str]) -> bool:
    path = urlparse(url).path or "/"
    return not any(path.startswith(rule) for rule in disallowed)


def first_line(text: Optional[str], limit: int = 160) -> str:
    return (text or "").strip().splitlines()[0][:limit] if (text or "").strip() else ""
