"""Asynchronous crawler: walks one site and checks every link it finds."""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import aiohttp

from .parser import (
    Link,
    clean_url,
    extract_links,
    is_internal,
    path_allowed,
    robots_disallowed,
)

USER_AGENT = "Mozilla/5.0 (compatible; BrokenLinkChecker/1.0; +https://github.com/Frtsnts10/30-days-code-challenge)"
MAX_BODY = 2 * 1024 * 1024  # never read more than 2 MB of a page
WARNING_CODES = {401, 403, 429, 451, 999}  # often "blocked a bot", not truly broken

OK, REDIRECT, WARNING, BROKEN, SKIPPED = "ok", "redirect", "warning", "broken", "skipped"


@dataclass
class CheckResult:
    url: str
    status: Optional[int] = None
    state: str = OK
    final_url: str = ""
    error: str = ""
    elapsed_ms: int = 0
    internal: bool = True


@dataclass
class Edge:
    """A link found on a page."""
    source: str
    link: Link


@dataclass
class CrawlOptions:
    concurrency: int = 20
    timeout: float = 15.0
    retries: int = 2
    max_depth: int = 3
    max_pages: int = 200
    include_assets: bool = False
    check_external: bool = True
    respect_robots: bool = True
    delay: float = 0.0
    insecure: bool = False  # skip TLS verification (only on user request)


@dataclass
class CrawlReport:
    start_url: str
    results: Dict[str, CheckResult] = field(default_factory=dict)
    edges: List[Edge] = field(default_factory=list)
    pages_crawled: int = 0
    duration: float = 0.0

    def rows(self) -> List[Tuple[Edge, CheckResult]]:
        return [(e, self.results[e.link.url]) for e in self.edges if e.link.url in self.results]

    def count(self, state: str) -> int:
        return sum(1 for r in self.results.values() if r.state == state)


ProgressFn = Callable[[int, int, str], None]  # done, discovered, current url


class Crawler:
    def __init__(self, start_url: str, options: Optional[CrawlOptions] = None,
                 progress: Optional[ProgressFn] = None):
        self.start_url = clean_url(start_url)
        self.opt = options or CrawlOptions()
        self.progress = progress
        self.report = CrawlReport(self.start_url)
        self._queue: "asyncio.Queue[Tuple[str, int, bool]]" = asyncio.Queue()
        self._seen: set = set()
        self._parsed: set = set()
        self._disallowed: List[str] = []
        self._internal_fetched = 0
        self._done = 0

    # ------------------------------------------------------------------ public
    async def run(self) -> CrawlReport:
        started = time.monotonic()
        connector = aiohttp.TCPConnector(limit=self.opt.concurrency, ssl=False if self.opt.insecure else None)
        timeout = aiohttp.ClientTimeout(total=self.opt.timeout, connect=min(10, self.opt.timeout))
        headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"}
        async with aiohttp.ClientSession(connector=connector, timeout=timeout, headers=headers) as session:
            self._session = session
            if self.opt.respect_robots:
                await self._load_robots()
            self._enqueue(self.start_url, 0)
            workers = [asyncio.create_task(self._worker()) for _ in range(max(1, self.opt.concurrency))]
            try:
                await self._queue.join()
            finally:
                for w in workers:
                    w.cancel()
                await asyncio.gather(*workers, return_exceptions=True)
        self.report.duration = time.monotonic() - started
        return self.report

    # ---------------------------------------------------------------- internals
    def _enqueue(self, url: str, depth: int) -> None:
        if url in self._seen:
            return
        self._seen.add(url)
        self._queue.put_nowait((url, depth, False))

    async def _load_robots(self) -> None:
        from urllib.parse import urlparse
        p = urlparse(self.start_url)
        try:
            async with self._session.get(f"{p.scheme}://{p.netloc}/robots.txt",
                                         timeout=aiohttp.ClientTimeout(total=8)) as resp:
                if resp.status == 200:
                    self._disallowed = robots_disallowed(await resp.text(errors="replace"))
        except Exception:
            self._disallowed = []  # no robots.txt (or unreachable): crawl normally

    async def _worker(self) -> None:
        while True:
            url, depth, _ = await self._queue.get()
            try:
                await self._process(url, depth)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # last line of defence: never kill a worker
                self.report.results[url] = CheckResult(url, None, BROKEN, error=f"internal error: {exc}")
            finally:
                self._done += 1
                if self.progress:
                    self.progress(self._done, len(self._seen), url)
                self._queue.task_done()

    async def _process(self, url: str, depth: int) -> None:
        internal = is_internal(url, self.start_url)
        if internal and self._internal_fetched >= self.opt.max_pages:
            self.report.results[url] = CheckResult(url, None, SKIPPED, error="max pages limit reached", internal=True)
            return
        if not internal and not self.opt.check_external:
            self.report.results[url] = CheckResult(url, None, SKIPPED, error="external check disabled", internal=False)
            return
        if internal:
            self._internal_fetched += 1
        if self.opt.delay:
            await asyncio.sleep(self.opt.delay)

        result, body = await self._fetch(url, want_body=internal and depth <= self.opt.max_depth)
        result.internal = internal
        self.report.results[url] = result

        if body is not None and result.state in (OK, REDIRECT):
            # redirects may land on another site; only crawl pages that stay internal
            if not is_internal(result.final_url or url, self.start_url):
                return
            page_url = result.final_url or url
            if page_url in self._parsed:  # e.g. a redirect that lands on an already-crawled page
                return
            self._parsed.add(page_url)
            self.report.pages_crawled += 1
            if depth >= self.opt.max_depth:
                return
            for link in extract_links(body, page_url, self.opt.include_assets):
                self.report.edges.append(Edge(page_url, link))
                if is_internal(link.url, self.start_url) and not path_allowed(link.url, self._disallowed):
                    if link.url not in self._seen:
                        self._seen.add(link.url)
                        self.report.results[link.url] = CheckResult(
                            link.url, None, SKIPPED, error="disallowed by robots.txt", internal=True)
                    continue
                self._enqueue(link.url, depth + 1)

    async def _fetch(self, url: str, want_body: bool) -> Tuple[CheckResult, Optional[str]]:
        """Fetch a URL with retries. Internal pages use GET (body is parsed), external use HEAD→GET."""
        last_error = ""
        status: Optional[int] = None
        final = url
        started = time.monotonic()
        for attempt in range(self.opt.retries + 1):
            try:
                method = "GET" if want_body else "HEAD"
                body = None
                async with self._session.request(method, url, allow_redirects=True, max_redirects=10) as resp:
                    status, final = resp.status, str(resp.url)
                    if want_body and resp.status < 400:
                        ctype = resp.headers.get("Content-Type", "").lower()
                        if "html" in ctype:
                            raw = await resp.content.read(MAX_BODY)
                            body = raw.decode(resp.charset or "utf-8", errors="replace")
                # Many servers reject HEAD: retry the same URL with GET
                if method == "HEAD" and status in (400, 403, 404, 405, 406, 501, 503):
                    async with self._session.get(url, allow_redirects=True, max_redirects=10) as resp:
                        status, final = resp.status, str(resp.url)
                if status is not None and status >= 500 and attempt < self.opt.retries:
                    last_error = f"HTTP {status}"
                    await asyncio.sleep(0.5 * (2 ** attempt))
                    continue
                if status == 429 and attempt < self.opt.retries:
                    await asyncio.sleep(1.0 * (attempt + 1))
                    continue
                elapsed = int((time.monotonic() - started) * 1000)
                return self._classify(url, status, final, elapsed), body
            except asyncio.TimeoutError:
                last_error = f"timeout after {self.opt.timeout:g}s"
            except aiohttp.TooManyRedirects:
                last_error = "too many redirects"
                break
            except aiohttp.ClientSSLError as exc:
                last_error = f"SSL error: {_short(exc)}"
                break
            except aiohttp.ClientConnectorError as exc:
                last_error = f"connection failed: {(exc.os_error.strerror if getattr(exc, 'os_error', None) and exc.os_error.strerror else _short(exc))}"
            except (aiohttp.ClientError, UnicodeError, ValueError) as exc:
                last_error = f"{type(exc).__name__}: {_short(exc)}"
            if attempt < self.opt.retries:
                await asyncio.sleep(0.5 * (2 ** attempt))
        elapsed = int((time.monotonic() - started) * 1000)
        return CheckResult(url, status, BROKEN, final, last_error or "unknown error", elapsed), None

    @staticmethod
    def _classify(url: str, status: Optional[int], final: str, elapsed: int) -> CheckResult:
        if status is None:
            return CheckResult(url, None, BROKEN, final, "no response", elapsed)
        if status in WARNING_CODES:
            return CheckResult(url, status, WARNING, final, f"HTTP {status} (site may block bots)", elapsed)
        if status >= 400:
            return CheckResult(url, status, BROKEN, final, f"HTTP {status}", elapsed)
        redirected = final.rstrip("/") != url.rstrip("/")
        return CheckResult(url, status, REDIRECT if redirected else OK, final, "", elapsed)


def _short(exc: BaseException) -> str:
    text = str(exc).strip().replace("\n", " ")
    return text[:140] or type(exc).__name__
