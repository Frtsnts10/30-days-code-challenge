"""Command line interface with Rich output."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from rich.console import Console
from rich.markup import escape
from rich.panel import Panel
from rich.progress import (BarColumn, DownloadColumn, Progress, SpinnerColumn, TextColumn,
                           TimeRemainingColumn, TransferSpeedColumn)
from rich.table import Table

from . import __version__
from .core import Downloader, Result, Settings, ffmpeg_available
from .errors import classify
from .utils import (AUDIO_FORMATS, BROWSERS, DEFAULT_TEMPLATE, PLAYLIST_TEMPLATE, collect_urls,
                    human_duration, human_size)

console = Console()
err_console = Console(stderr=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="mediadl",
        description="Download videos or audio from 1000+ sites with automatic file naming "
                    "and friendly handling of private / unavailable videos.")
    p.add_argument("urls", nargs="*", help="one or more video/playlist URLs")
    p.add_argument("-b", "--batch-file", type=Path, help="text file with one URL per line (# = comment)")
    p.add_argument("-o", "--output", type=Path, default=Path("downloads"), help="output folder (default: downloads)")
    p.add_argument("-a", "--audio", nargs="?", const="mp3", choices=AUDIO_FORMATS, metavar="FORMAT",
                   help=f"extract audio only (default mp3; one of: {', '.join(AUDIO_FORMATS)})")
    p.add_argument("-q", "--quality", type=int, metavar="HEIGHT",
                   help="maximum video height, e.g. 720 or 1080 (default: best)")
    p.add_argument("-t", "--template", help="yt-dlp output template "
                   f"(default: {DEFAULT_TEMPLATE})")
    p.add_argument("-p", "--playlist", action="store_true", help="download whole playlists (default: single video)")
    p.add_argument("--subs", action="store_true", help="download & embed subtitles (en, id) when available")
    p.add_argument("--cookies", type=Path, help="Netscape cookies.txt for private / age-gated videos")
    p.add_argument("--cookies-from-browser", choices=BROWSERS, metavar="BROWSER",
                   help=f"read cookies from a browser ({', '.join(BROWSERS)})")
    p.add_argument("--archive", type=Path, nargs="?", const=Path("archive.txt"),
                   help="remember downloaded IDs (default file: archive.txt) and skip repeats")
    p.add_argument("--proxy", help="proxy URL, e.g. http://127.0.0.1:8080")
    p.add_argument("--retries", type=int, default=5, help="network retries per file (default 5)")
    p.add_argument("--sleep", type=float, default=0.0, help="seconds to wait between downloads")
    p.add_argument("--info", action="store_true", help="only show title/uploader/duration, do not download")
    p.add_argument("--no-color", action="store_true", help="disable colours")
    p.add_argument("-V", "--version", action="version", version=f"mediadl {__version__}")
    return p


def validate(args: argparse.Namespace, parser: argparse.ArgumentParser) -> None:
    if args.quality is not None and not 100 <= args.quality <= 4320:
        parser.error("--quality must be a height between 100 and 4320 (e.g. 720)")
    if args.retries < 0 or args.sleep < 0:
        parser.error("--retries and --sleep must be >= 0")
    if args.cookies and not args.cookies.is_file():
        parser.error(f"cookies file not found: {args.cookies}")
    if args.audio and args.quality:
        parser.error("--quality cannot be combined with --audio")


class ProgressUI:
    """Rich progress bar fed by yt-dlp progress hooks."""

    def __init__(self) -> None:
        self.progress = Progress(
            SpinnerColumn(), TextColumn("[cyan]{task.description}", justify="left"),
            BarColumn(bar_width=None), DownloadColumn(), TransferSpeedColumn(), TimeRemainingColumn(),
            console=console, transient=True)
        self.tasks: dict[str, int] = {}

    def __enter__(self):
        self.progress.start()
        return self

    def __exit__(self, *exc):
        self.progress.stop()

    def __call__(self, d: dict) -> None:
        name = Path(d.get("filename") or "?").name
        short = escape((name[:42] + "…") if len(name) > 43 else name)
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        done = d.get("downloaded_bytes") or 0
        key = d.get("filename") or "?"
        if key not in self.tasks:
            self.tasks[key] = self.progress.add_task(short, total=total)
        tid = self.tasks[key]
        if d.get("status") == "finished":
            self.progress.update(tid, completed=total or done, total=total or done)
        else:
            self.progress.update(tid, completed=done, total=total)


def show_info(dl: Downloader, urls: list[str]) -> int:
    failures = 0
    for url in urls:
        try:
            info = dl.probe(url)
        except Exception as exc:  # noqa: BLE001 - classified below
            f = classify(exc)
            err_console.print(f"[red]✗[/] {escape(url)}\n  {f.message}" + (f"\n  [dim]{f.hint}[/]" if f.hint else ""))
            failures += 1
            continue
        t = Table(show_header=False, box=None, padding=(0, 2))
        t.add_row("[bold]Title[/]", escape(str(info.get("title"))))
        t.add_row("[bold]Uploader[/]", str(info.get("uploader") or info.get("channel") or "-"))
        t.add_row("[bold]Duration[/]", human_duration(info.get("duration")))
        if info.get("entries") is not None:
            t.add_row("[bold]Items[/]", str(len(list(info["entries"]))))
        if info.get("filesize") or info.get("filesize_approx"):
            t.add_row("[bold]Size[/]", human_size(info.get("filesize") or info.get("filesize_approx")))
        console.print(Panel(t, title=f"[green]{url}", title_align="left", border_style="green"))
    return 1 if failures else 0


def print_summary(results: list[Result]) -> None:
    table = Table(title="Summary", header_style="bold magenta", expand=False)
    table.add_column("#", justify="right")
    table.add_column("Status")
    table.add_column("Title / URL", overflow="fold", max_width=48)
    table.add_column("Details", overflow="fold", max_width=52)
    for i, r in enumerate(results, 1):
        if r.ok and r.skipped:
            table.add_row(str(i), "[yellow]SKIPPED[/]", escape(r.title or r.url), "already downloaded")
        elif r.ok:
            names = escape(", ".join(Path(f).name for f in r.files[-2:]) or "-")
            table.add_row(str(i), "[green]OK[/]", escape(r.title or r.url), f"{names} ({r.seconds:.1f}s)")
        else:
            f = r.failure
            detail = f"{f.message}" + (f"\n[dim]{f.hint}[/]" if f.hint else "")
            table.add_row(str(i), "[red]FAILED[/]", escape(r.url), detail)
    console.print(table)
    ok = sum(r.ok and not r.skipped for r in results)
    skipped = sum(r.skipped for r in results)
    bad = sum(not r.ok for r in results)
    console.print(f"[green]{ok} downloaded[/] · [yellow]{skipped} skipped[/] · [red]{bad} failed[/]")


def main(argv: list[str] | None = None) -> int:
    global console, err_console
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.no_color:
        console, err_console = Console(no_color=True), Console(stderr=True, no_color=True)
    validate(args, parser)

    try:
        urls, invalid = collect_urls(args.urls, args.batch_file)
    except ValueError as exc:
        err_console.print(f"[red]Error:[/] {exc}")
        return 2
    for bad in invalid:
        err_console.print(f"[yellow]Ignoring invalid URL:[/] {bad!r}")
    if not urls:
        err_console.print("[red]No valid URLs given.[/] Try: mediadl https://example.com/video  (see --help)")
        return 2

    template = args.template or (PLAYLIST_TEMPLATE if args.playlist else DEFAULT_TEMPLATE)
    settings = Settings(output_dir=args.output, template=template, audio=args.audio, quality=args.quality,
                        cookies=args.cookies, browser=args.cookies_from_browser, archive=args.archive,
                        proxy=args.proxy, retries=args.retries, sleep=args.sleep,
                        playlist=args.playlist, subtitles=args.subs)

    if (args.audio or args.subs) and not ffmpeg_available():
        err_console.print("[red]FFmpeg is required for --audio/--subs but was not found.[/] "
                          "Install it (apt install ffmpeg / brew install ffmpeg / winget install ffmpeg).")
        return 2
    if not ffmpeg_available():
        err_console.print("[yellow]Note:[/] FFmpeg not found - only pre-merged (single file) formats will be used.")

    try:
        dl = Downloader(settings)
    except RuntimeError as exc:
        err_console.print(f"[red]{exc}[/]")
        return 2

    if args.info:
        return show_info(dl, urls)

    console.print(f"[bold cyan]mediadl[/] · {len(urls)} URL(s) → [bold]{args.output}[/]")
    results: list[Result] = []
    try:
        with ProgressUI() as ui:
            dl.on_progress = ui
            for i, url in enumerate(urls, 1):
                ui.progress.console.print(f"[dim]\\[{i}/{len(urls)}][/] {escape(url)}")
                res = dl.download(url)
                if res.ok:
                    ui.progress.console.print("  [green]✓ done[/]" if not res.skipped else "  [yellow]↷ skipped[/]")
                else:
                    ui.progress.console.print(f"  [red]✗ {res.failure.message}[/]")
                results.append(res)
    except KeyboardInterrupt:
        err_console.print("\n[yellow]Interrupted. Partial files (.part) are kept so you can resume.[/]")
        if results:
            print_summary(results)
        return 130
    print_summary(results)
    return 0 if all(r.ok for r in results) else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
