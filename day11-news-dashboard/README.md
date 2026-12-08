# 📰 News Scraper to Dashboard — Day 11 / 30

Scrape news headlines with **Puppeteer** (headless Chrome) and turn them into a single, beautiful static `index.html` dashboard: responsive cards, live search, per-source filters, sorting and light/dark mode. The output has no external dependencies, so you can open it offline or host it anywhere.

- Built-in sources: **Hacker News** and **Lobsters**
- Add **any site** with CSS selectors (`--url` / `--item`)
- Sources are scraped in parallel; one failing source never breaks the others
- Retries, timeouts, friendly network errors, atomic writes (a failed run never destroys your last good dashboard)
- All scraped text is HTML-escaped and only `http(s)` links are emitted

## Prerequisites

- Node.js 18+ (tested on 22)
- Internet access (Chrome is downloaded by Puppeteer during `npm install`)

## Install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day11-news-dashboard
npm install
```

If Chrome could not be downloaded (offline/CI), point Puppeteer to an existing browser:

```bash
export PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium   # see .env.example
```

## Usage

```bash
node bin/newsdash.js                       # all built-in sources -> index.html
node bin/newsdash.js -s hackernews -n 10   # only Hacker News, 10 stories
node bin/newsdash.js -o public/index.html --json news.json --title "Tech Radar"
node bin/newsdash.js --url https://example.com/blog --item "article" \
     --title-sel h2 --summary-sel p --label "Example Blog"
```

| Option | Description |
|---|---|
| `-s, --source` | Comma-separated built-in sources (`hackernews,lobsters`) |
| `-n, --limit` | Max stories per source (default 20) |
| `-o, --out` | Output HTML file (default `index.html`) |
| `--json` | Also save scraped data as JSON |
| `--title` | Dashboard title |
| `--timeout`, `--retries` | Page timeout in seconds (30) and retries per source (1) |
| `--url --item ...` | Custom site: `--item` selects each article block; optional `--title-sel`, `--link-sel`, `--summary-sel`, `--image-sel`, `--label` |
| `-l, --list` / `-h` | List sources / help |

Exit codes: `0` ok · `1` nothing scraped · `2` bad arguments · `3` partial success (some source failed) · `4` Chrome could not start.

### Example output

```
📰 newsdash — scraping 2 source(s), up to 20 stories each

✔ Hacker News     20 stories 2.1s
✔ Lobsters        20 stories 1.8s

✔ Done — 40 stories in 2.4s
  Dashboard: /home/me/30-days-code-challenge/day11-news-dashboard/index.html
```

When a source is unreachable you get a friendly message and the dashboard still builds from the rest:

```
✖ Hacker News    Proxy/tunnel connection failed (check your proxy or firewall settings).
```

## Tests

```bash
npm test
```

Unit tests cover escaping, URL safety, de-duplication and validation. Integration tests spin up a local HTTP server with fixture pages and drive real headless Chrome (they skip automatically if Chrome is unavailable).

## Project structure

```
day11-news-dashboard/
├── bin/newsdash.js        # CLI (arguments, coloured output, exit codes)
├── src/
│   ├── sources.js         # Hacker News, Lobsters and generic selector extractors
│   ├── scraper.js         # Puppeteer: retries, timeouts, parallelism, normalising
│   ├── render.js          # HTML dashboard generator (CSS + JS inlined)
│   └── index.js           # build(): scrape -> render -> atomic write
├── test/
│   ├── dashboard.test.js
│   └── fixtures/          # HTML pages used by the tests
├── .env.example
├── package.json
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
