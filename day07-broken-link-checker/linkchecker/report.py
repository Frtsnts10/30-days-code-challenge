"""CSV export and terminal summary."""

from __future__ import annotations

import csv
import os
from typing import Iterable, List, Tuple

from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from .crawler import BROKEN, OK, REDIRECT, SKIPPED, WARNING, CheckResult, CrawlReport, Edge

CSV_HEADER = ["source_page", "link_url", "link_text", "tag", "type", "status_code", "result",
              "final_url", "error", "response_ms"]

STYLE = {OK: "green", REDIRECT: "cyan", WARNING: "yellow", BROKEN: "bold red", SKIPPED: "dim"}


def select_rows(report: CrawlReport, include_all: bool) -> List[Tuple[Edge, CheckResult]]:
    wanted = {BROKEN, WARNING} if not include_all else {BROKEN, WARNING, OK, REDIRECT, SKIPPED}
    return [(e, r) for e, r in report.rows() if r.state in wanted]


def write_csv(report: CrawlReport, path: str, include_all: bool = False) -> int:
    """Write the CSV report atomically. Returns the number of data rows written."""
    rows = select_rows(report, include_all)
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", newline="", encoding="utf-8-sig") as fh:  # BOM so Excel reads UTF-8
            writer = csv.writer(fh)
            writer.writerow(CSV_HEADER)
            for edge, res in rows:
                writer.writerow([
                    edge.source, edge.link.url, edge.link.text, edge.link.tag,
                    "internal" if res.internal else "external",
                    res.status if res.status is not None else "", res.state,
                    res.final_url if res.final_url != res.url else "", res.error, res.elapsed_ms,
                ])
        os.replace(tmp, path)
    except OSError:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
        raise
    return len(rows)


def print_summary(report: CrawlReport, console: Console, csv_path: str, csv_rows: int,
                  show_limit: int = 25) -> None:
    broken = [(e, r) for e, r in report.rows() if r.state == BROKEN]
    warnings = [(e, r) for e, r in report.rows() if r.state == WARNING]

    if broken:
        table = Table(title=f"❌ Broken links ({len(broken)})", title_style="bold red", show_lines=False,
                      header_style="bold", expand=True)
        table.add_column("Status", justify="center", no_wrap=True)
        table.add_column("Broken link", overflow="fold", ratio=5)
        table.add_column("Found on", overflow="fold", ratio=4)
        table.add_column("Reason", overflow="fold", ratio=3)
        for edge, res in broken[:show_limit]:
            table.add_row(str(res.status or "ERR"), edge.link.url, edge.source, res.error)
        console.print(table)
        if len(broken) > show_limit:
            console.print(f"[dim]… and {len(broken) - show_limit} more (see the CSV report)[/]")

    counts = Table.grid(padding=(0, 2))
    counts.add_row("Pages crawled", f"[bold]{report.pages_crawled}[/]")
    counts.add_row("Unique URLs checked", f"[bold]{len(report.results) - report.count(SKIPPED)}[/]")
    counts.add_row("[green]OK[/]", str(report.count(OK)))
    counts.add_row("[cyan]Redirected[/]", str(report.count(REDIRECT)))
    counts.add_row("[yellow]Warnings (blocked/auth)[/]", str(len(set(r.url for _, r in warnings))))
    counts.add_row("[red]Broken[/]", f"[bold red]{report.count(BROKEN)}[/]")
    counts.add_row("[dim]Skipped[/]", str(report.count(SKIPPED)))
    counts.add_row("Duration", f"{report.duration:.1f}s")
    counts.add_row("CSV report", f"{csv_path} ({csv_rows} rows)")
    verdict = "[bold green]✔ No broken links found[/]" if not report.count(BROKEN) else \
        f"[bold red]✘ {report.count(BROKEN)} broken link(s) found[/]"
    console.print(Panel(counts, title=f"Summary — {report.start_url}", subtitle=verdict, border_style="blue"))
