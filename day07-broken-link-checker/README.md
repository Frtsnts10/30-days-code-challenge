# 🔗 Broken Link Checker

> **Day 7 / 30 — Daily Coding Project** · Python · Lightweight Automation

An asynchronous website crawler that finds **broken links** and writes them to a **CSV report**. It crawls your site page by page (same domain), checks every link it finds — internal and external — in parallel with `asyncio` + `aiohttp`, and prints a clean colour summary in the terminal.

## ✨ Features

- ⚡ **Fast & async** — up to 200 parallel requests (default 20), each unique URL checked only once.
- 🕸️ **Smart crawling** — follows internal pages up to `--depth` / `--max-pages`, understands `<base href>`, ignores `mailto:`, `tel:`, `javascript:` and `#fragments`, reads at most 2 MB per page.
- 🔁 **Robust networking** — timeouts, retries with backoff on network errors / 5xx / 429, HEAD → GET fallback for servers that reject HEAD, redirect tracking, friendly SSL/DNS/connection messages.
- 🚦 **Honest classification** — `ok`, `redirect`, `warning` (401/403/429/999: probably a bot block, not a dead link), `broken`, `skipped`.
- 🤖 Respects `robots.txt` (`--ignore-robots` to disable) and has `--delay` to be polite.
- 🖼️ Optional asset checking (`--assets`: images, scripts, stylesheets, iframes).
- 📄 **CSV report** (UTF-8 with BOM, opens correctly in Excel) written atomically.
- 🧪 Exit code `0` = no broken links, `1` = broken links found, `2` = usage/network error (CI friendly).

## 📋 Prerequisites

- Python 3.9+
- `pip install -r requirements.txt` (aiohttp, beautifulsoup4, rich)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day07-broken-link-checker
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## 🚀 Usage

```bash
python -m linkchecker https://example.com
python -m linkchecker example.com -d 2 -m 100 -c 30 -o my-report.csv
python -m linkchecker https://example.com --internal-only --assets --all
```

| Option | Default | Meaning |
|---|---|---|
| `-o, --output` | `report-<host>-<time>.csv` | CSV path |
| `-c, --concurrency` | 20 | parallel requests (1–200) |
| `-d, --depth` | 3 | link depth from the start page |
| `-m, --max-pages` | 200 | max internal pages fetched |
| `-t, --timeout` | 15 | seconds per request |
| `-r, --retries` | 2 | retries for network errors / 5xx |
| `--delay` | 0 | pause before each request |
| `--assets` | off | also check img/script/link/iframe |
| `--internal-only` | off | skip links to other sites |
| `--all` | off | CSV includes OK links too (default: only broken + warnings) |
| `--ignore-robots`, `--insecure`, `--no-progress` | | misc switches |

### Example (real run against a small local demo site)

```text
🔗 Broken Link Checker v1.0.0 — crawling http://localhost:8765/

                              ❌ Broken links (3)
┏━━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━━━━━━━━┳━━━━━━━━━━━━━━━━┓
┃ Status ┃ Broken link                ┃ Found on              ┃ Reason         ┃
┡━━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━━━━━━━━╇━━━━━━━━━━━━━━━━┩
│  404   │ http://localhost:8765/gone │ http://localhost:8765/│ HTTP 404       │
│  ERR   │ https://example.invalid/x  │ http://localhost:8765/│ connection …   │
│  404   │ http://localhost:8765/team │ …/about.html          │ HTTP 404       │
╰──────────────────────────────────────────────────────────────────────────────╯
╭────────────────────── Summary — http://localhost:8765/ ──────────────────────╮
│ Pages crawled 2 · Unique URLs checked 5 · OK 2 · Broken 3 · CSV report (3 rows) │
╰────────────────────────── ✘ 3 broken link(s) found ──────────────────────────╯
```

`report.csv`:

```csv
source_page,link_url,link_text,tag,type,status_code,result,final_url,error,response_ms
http://localhost:8765/,http://localhost:8765/gone.html,Gone,a,internal,404,broken,,HTTP 404,1
http://localhost:8765/,https://example.invalid/x,Dead external,a,external,,broken,,connection failed: Name or service not known,2
```

## 🗂️ Project structure

```
day07-broken-link-checker/
├── linkchecker/
│   ├── __init__.py
│   ├── __main__.py      # python -m linkchecker
│   ├── cli.py           # argument parsing, progress bar, exit codes
│   ├── crawler.py       # async crawler, retries, classification
│   ├── parser.py        # link extraction, URL helpers, robots.txt
│   └── report.py        # CSV export + terminal summary
├── tests/               # pytest suite (local aiohttp test servers)
├── requirements.txt
├── requirements-dev.txt
└── README.md
```

## 🧪 Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q      # 10 tests
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
