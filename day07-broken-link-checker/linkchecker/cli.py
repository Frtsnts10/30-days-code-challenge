"""Command-line interface."""

from __future__ import annotations

import argparse
import asyncio
import sys
from datetime import datetime
from typing import List, Optional

from rich.console import Console
from rich.progress import BarColumn, Progress, SpinnerColumn, TextColumn, TimeElapsedColumn

from . import __version__
from .crawler import BROKEN, Crawler, CrawlOptions
from .parser import normalize_start_url
from .report import print_summary, write_csv


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="linkchecker",
        description="Asynchronously crawl a website and report broken links to the terminal and a CSV file.")
    p.add_argument("url", help="start URL, e.g. https://example.com (https:// is added if missing)")
    p.add_argument("-o", "--output", help="CSV report path (default: report-<host>-<timestamp>.csv)")
    p.add_argument("-c", "--concurrency", type=int, default=20, help="parallel requests (default: 20)")
    p.add_argument("-d", "--depth", type=int, default=3, help="max link depth from the start page (default: 3)")
    p.add_argument("-m", "--max-pages", type=int, default=200, help="max internal pages to fetch (default: 200)")
    p.add_argument("-t", "--timeout", type=float, default=15.0, help="per-request timeout in seconds (default: 15)")
    p.add_argument("-r", "--retries", type=int, default=2, help="retries on network errors / 5xx (default: 2)")
    p.add_argument("--delay", type=float, default=0.0, help="pause before every request, in seconds (be polite)")
    p.add_argument("--assets", action="store_true", help="also check images, scripts, stylesheets and iframes")
    p.add_argument("--internal-only", action="store_true", help="do not check links to other websites")
    p.add_argument("--all", action="store_true", help="write every checked link to the CSV, not only problems")
    p.add_argument("--ignore-robots", action="store_true", help="do not obey robots.txt Disallow rules")
    p.add_argument("--insecure", action="store_true", help="skip TLS certificate verification")
    p.add_argument("--no-progress", action="store_true", help="disable the progress bar")
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    return p


def _validate(args: argparse.Namespace) -> Optional[str]:
    if not 1 <= args.concurrency <= 200:
        return "--concurrency must be between 1 and 200"
    if args.depth < 0:
        return "--depth must be 0 or greater"
    if args.max_pages < 1:
        return "--max-pages must be at least 1"
    if args.timeout <= 0:
        return "--timeout must be greater than 0"
    if args.retries < 0:
        return "--retries must be 0 or greater"
    if args.delay < 0:
        return "--delay must be 0 or greater"
    return None


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    console = Console()
    err = Console(stderr=True)

    problem = _validate(args)
    if problem:
        err.print(f"[bold red]Error:[/] {problem}")
        return 2
    try:
        start = normalize_start_url(args.url)
    except ValueError as exc:
        err.print(f"[bold red]Error:[/] {exc}")
        return 2

    from urllib.parse import urlparse
    host = urlparse(start).hostname or "site"
    output = args.output or f"report-{host}-{datetime.now():%Y%m%d-%H%M%S}.csv"

    options = CrawlOptions(
        concurrency=args.concurrency, timeout=args.timeout, retries=args.retries, max_depth=args.depth,
        max_pages=args.max_pages, include_assets=args.assets, check_external=not args.internal_only,
        respect_robots=not args.ignore_robots, delay=args.delay, insecure=args.insecure)

    console.print(f"🔗 [bold]Broken Link Checker[/] v{__version__} — crawling [cyan]{start}[/]")
    console.print(f"[dim]depth {options.max_depth} · max {options.max_pages} pages · {options.concurrency} parallel · "
                  f"{'internal only' if args.internal_only else 'external links included'}[/]\n")

    use_bar = not args.no_progress and console.is_terminal
    progress = Progress(SpinnerColumn(), TextColumn("[bold]{task.completed}[/]/{task.total} URLs"), BarColumn(),
                        TimeElapsedColumn(), TextColumn("[dim]{task.fields[current]}", justify="left"),
                        console=console, transient=True, disable=not use_bar)
    try:
        with progress:
            task = progress.add_task("crawl", total=1, current="")

            def on_progress(done: int, discovered: int, current: str) -> None:
                progress.update(task, completed=done, total=max(discovered, done), current=current[:60])

            crawler = Crawler(start, options, on_progress)
            report = asyncio.run(crawler.run())
    except KeyboardInterrupt:
        err.print("\n[yellow]Interrupted — no report written.[/]")
        return 130
    except Exception as exc:
        err.print(f"[bold red]Crawl failed:[/] {exc}")
        return 2

    first = report.results.get(start)
    if first is not None and first.state == BROKEN and not report.edges:
        err.print(f"[bold red]Could not open the start page:[/] {first.error or 'unknown error'}")
        err.print("[dim]Check the URL and your internet connection, or raise --timeout.[/]")
        return 2

    try:
        rows = write_csv(report, output, include_all=args.all)
    except OSError as exc:
        err.print(f"[bold red]Could not write CSV '{output}':[/] {exc.strerror or exc}")
        return 2

    print_summary(report, console, output, rows)
    return 1 if report.count(BROKEN) else 0


if __name__ == "__main__":
    sys.exit(main())
