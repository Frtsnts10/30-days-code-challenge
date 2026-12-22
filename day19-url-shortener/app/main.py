"""URL shortener: FastAPI + SQLite (stdlib sqlite3) + Jinja2."""
import os
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Form, Request
from fastapi.responses import RedirectResponse
from fastapi.templating import Jinja2Templates

HERE = Path(__file__).parent
ALIAS_RE = re.compile(r"^[A-Za-z0-9_-]{3,32}$")
RESERVED = {"stats", "delete", "shorten", "static", "favicon.ico", "docs", "openapi.json", "redoc"}
ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CHART_DAYS = 14

SCHEMA = """
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  clicked_at TEXT NOT NULL,
  referrer TEXT
);
CREATE INDEX IF NOT EXISTS idx_clicks_link ON clicks(link_id);
"""


def now() -> datetime:
    return datetime.now(timezone.utc)


def validate_url(raw: str, own_host: str | None) -> str:
    """Return the cleaned URL or raise ValueError with a friendly message."""
    url = (raw or "").strip()
    if not url:
        raise ValueError("Please enter a URL.")
    if len(url) > 2048:
        raise ValueError("That URL is too long (max 2048 characters).")
    try:
        parts = urlsplit(url)
        host = parts.hostname
        parts.port  # raises ValueError on a bad port
    except ValueError:
        raise ValueError("That doesn't look like a valid URL.") from None
    if parts.scheme not in ("http", "https"):
        raise ValueError("Only http:// and https:// URLs are allowed.")
    if not host:
        raise ValueError("The URL needs a host name, e.g. https://example.com.")
    if own_host and host.lower() == own_host.lower():
        raise ValueError("You can't shorten a link that points to this shortener itself.")
    return url


def create_app(db_path: str | None = None, base_url: str | None = None) -> FastAPI:
    db_path = db_path or os.environ.get("SHORTENER_DB", "shortener.db")
    base_url = (base_url if base_url is not None else os.environ.get("BASE_URL", "")).rstrip("/")
    app = FastAPI(title="URL Shortener")
    templates = Jinja2Templates(directory=str(HERE / "templates"))

    def db():
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    with closing(db()) as conn, conn:
        conn.executescript(SCHEMA)

    def own_host(request: Request) -> str | None:
        return urlsplit(base_url).hostname if base_url else request.url.hostname

    def origin(request: Request) -> str:
        return base_url or str(request.base_url).rstrip("/")

    def render_index(request, status=200, error=None, form=None):
        with closing(db()) as conn:
            links = conn.execute(
                "SELECT l.*, (SELECT COUNT(*) FROM clicks c WHERE c.link_id = l.id) AS clicks "
                "FROM links l ORDER BY l.id DESC"
            ).fetchall()
        return templates.TemplateResponse(
            request, "index.html",
            {"links": links, "origin": origin(request), "error": error, "form": form or {}},
            status_code=status,
        )

    @app.get("/")
    def index(request: Request):
        return render_index(request)

    @app.post("/shorten")
    def shorten(request: Request, url: str = Form(""), alias: str = Form("")):
        alias = alias.strip()
        form = {"url": url, "alias": alias}
        try:
            clean = validate_url(url, own_host(request))
            if alias and not ALIAS_RE.match(alias):
                raise ValueError("Alias must be 3-32 characters: letters, digits, '-' or '_'.")
            if alias.lower() in RESERVED:
                raise ValueError(f"'{alias}' is a reserved word, pick another alias.")
        except ValueError as e:
            return render_index(request, 400, str(e), form)
        with closing(db()) as conn:
            for _ in range(10):
                code = alias or "".join(secrets.choice(ALPHABET) for _ in range(6))
                try:
                    with conn:
                        conn.execute("INSERT INTO links (code, url, created_at) VALUES (?, ?, ?)",
                                     (code, clean, now().isoformat()))
                    return RedirectResponse(f"/stats/{code}?created=1", status_code=303)
                except sqlite3.IntegrityError:
                    if alias:
                        return render_index(request, 409, f"The alias '{alias}' is already taken.", form)
        return render_index(request, 500, "Could not generate a free short code, try again.", form)

    def stats_data(conn, link):
        today = now().date()
        days = [today - timedelta(days=i) for i in range(CHART_DAYS - 1, -1, -1)]
        counts = {d.isoformat(): 0 for d in days}
        for r in conn.execute("SELECT substr(clicked_at, 1, 10) AS d, COUNT(*) AS n FROM clicks "
                              "WHERE link_id = ? GROUP BY d", (link["id"],)):
            if r["d"] in counts:
                counts[r["d"]] = r["n"]
        total = conn.execute("SELECT COUNT(*) FROM clicks WHERE link_id = ?", (link["id"],)).fetchone()[0]
        recent = conn.execute("SELECT clicked_at, referrer FROM clicks WHERE link_id = ? "
                              "ORDER BY id DESC LIMIT 10", (link["id"],)).fetchall()
        peak = max(counts.values()) or 1
        bars = [{"day": d, "n": n, "h": round(n / peak * 80)} for d, n in counts.items()]
        return total, bars, recent, peak

    @app.get("/stats/{code}")
    def stats(request: Request, code: str, created: int = 0):
        with closing(db()) as conn:
            link = conn.execute("SELECT * FROM links WHERE code = ?", (code,)).fetchone()
            if not link:
                return templates.TemplateResponse(request, "404.html", {"code": code}, status_code=404)
            total, bars, recent, peak = stats_data(conn, link)
        return templates.TemplateResponse(request, "stats.html", {
            "link": link, "short": f"{origin(request)}/{code}", "total": total,
            "bars": bars, "recent": recent, "peak": peak, "created": bool(created)})

    @app.post("/delete/{code}")
    def delete(code: str):
        with closing(db()) as conn, conn:
            conn.execute("DELETE FROM links WHERE code = ?", (code,))
        return RedirectResponse("/", status_code=303)

    @app.get("/{code}")
    def go(request: Request, code: str):
        with closing(db()) as conn:
            link = conn.execute("SELECT * FROM links WHERE code = ?", (code,)).fetchone()
            if not link:
                return templates.TemplateResponse(request, "404.html", {"code": code}, status_code=404)
            with conn:
                conn.execute("INSERT INTO clicks (link_id, clicked_at, referrer) VALUES (?, ?, ?)",
                             (link["id"], now().isoformat(), request.headers.get("referer", "")[:500] or None))
        return RedirectResponse(link["url"], status_code=307)

    return app


app = create_app()
