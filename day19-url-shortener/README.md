# 🔗 URL Shortener — Day 19 / 30

A full-stack URL shortener built with **FastAPI**, **SQLite** (stdlib `sqlite3`) and **Jinja2**. Shorten a link (random code or your own alias), share it, and watch per-link statistics: total clicks, a clicks-per-day chart (plain SVG, no JS libraries) and the latest referrers.

- Validation: only `http://` / `https://`, host required, max 2048 chars, links pointing back at the shortener itself are blocked
- Custom aliases (3–32 chars `A-Za-z0-9_-`), reserved words and duplicates rejected with friendly messages
- Redirect route (`/<code>`, HTTP 307) that records the click + `Referer`
- Links list with copy-to-clipboard and delete (stats are deleted with the link)
- Responsive UI with automatic dark mode

## Prerequisites

- Python 3.10+

## Clone & install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day19-url-shortener
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # optional, see Configuration
```

## Run

```bash
uvicorn app.main:app --port 8000
# open http://127.0.0.1:8000
```

Environment variables (export them or set them in your shell; `.env` is not auto-loaded):

| Variable | Default | Meaning |
|---|---|---|
| `SHORTENER_DB` | `shortener.db` | SQLite file path |
| `BASE_URL` | *(derived from request)* | Public URL shown in short links; also used for the self-loop check (set it behind a proxy) |

### Example session

```
$ curl -si -d "url=https://github.com/Frtsnts10&alias=github" localhost:8000/shorten
HTTP/1.1 303 See Other
location: /stats/github?created=1

$ curl -si localhost:8000/github -H "Referer: https://news.ycombinator.com/"
HTTP/1.1 307 Temporary Redirect
location: https://github.com/Frtsnts10

$ curl -s -d "url=ftp://x.com" localhost:8000/shorten | grep alert
  <p class="err" role="alert">Only http:// and https:// URLs are allowed.</p>
```

Open `/stats/github` in a browser for the click chart and referrer list.

## Tests

```bash
python -m pytest -q      # 18 passed
```

## Folder structure

```
day19-url-shortener/
├── app/
│   ├── main.py            # routes, validation, SQLite access
│   └── templates/         # base, index, stats, 404 (Jinja2)
├── tests/test_app.py      # FastAPI TestClient tests
├── requirements.txt
├── .env.example
└── .gitignore
```

## License

MIT — see [../LICENSE](../LICENSE).
