# 📡 Uptime Monitor — Day 23 / 30

A self-hosted uptime monitor with a live dashboard. Add URLs to watch; a background checker probes them on an interval, measures response time, tracks incidents and shows up/down status, 24h/7d uptime, a response-time line chart and an uptime bar per monitor.

- Add / edit / delete / pause / resume monitors (name, URL, interval, timeout, expected status) and "Check now"
- Background scheduler, response time measured per check, redirects are *not* followed
- Persistence in a JSON file with atomic writes (temp file + rename); a corrupt file is moved aside, never overwritten
- History retention cap per monitor (`MAX_HISTORY`) and incident cap
- Dark mode (follows the OS, toggle button), responsive layout
- Chart.js is installed from npm and served locally, so the dashboard works offline

## Prerequisites

- Node.js 18+ (developed on 22)

## Clone & install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day23-uptime-monitor
npm install
cp .env.example .env   # optional, defaults work
```

## Run

```bash
npm start
```

```
Uptime monitor running at http://127.0.0.1:3023  (data: /.../data/monitor.json)
```

Open <http://127.0.0.1:3023> and click **+ Add monitor**.

### Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `3023` / `127.0.0.1` | Listen address |
| `DATA_FILE` | `./data/monitor.json` | Persistence file |
| `MAX_HISTORY` | `20000` | Max checks kept per monitor (≈14 days at 60 s) |
| `MAX_INCIDENTS` | `500` | Max incidents kept |
| `MIN_INTERVAL_SEC` | `5` | Smallest allowed interval |
| `ALLOW_PRIVATE_HOSTS` | `true` | `false` blocks loopback/private/link-local targets |

### REST API

```bash
$ curl -X POST localhost:3023/api/monitors -H 'content-type: application/json' \
    -d '{"name":"Docs","url":"https://example.com","intervalSec":30}'
{"id":"5d1e…","name":"Docs","url":"https://example.com/","intervalSec":30,"timeoutMs":10000,"expectedStatus":200,"paused":false,…}

$ curl -X POST localhost:3023/api/monitors -H 'content-type: application/json' -d '{"name":"x","url":"ftp://host"}'
{"error":"Only http:// and https:// URLs are allowed."}
```

Endpoints: `GET /api/dashboard`, `POST /api/monitors`, `PUT|DELETE /api/monitors/:id`, `POST /api/monitors/:id/pause|resume|check`, `GET /api/monitors/:id/history?limit=N`.

## Security / SSRF note

A monitor tool by nature makes requests to user-supplied URLs, which is the classic SSRF shape. What is done here:

- Only `http://` and `https://` URLs; embedded credentials rejected.
- Redirects are never followed, so a public URL cannot bounce the checker to an internal address.
- Only the status code is stored; response bodies are discarded and never shown.
- With `ALLOW_PRIVATE_HOSTS=false`, the host is resolved and loopback/private/link-local/CGNAT addresses (e.g. cloud metadata `169.254.169.254`) are refused.

Limits: the default is `true` because monitoring internal services is a common use. The DNS check is not pinned to the connection (DNS-rebinding is possible), and there is **no authentication**. Keep `HOST=127.0.0.1` or put it behind an authenticating reverse proxy before exposing it, and set `ALLOW_PRIVATE_HOSTS=false` for any multi-user deployment.

## Tests

```bash
npm test
```

Spins up a local HTTP server that simulates up, down (503), slow (timeout) and redirecting endpoints, and covers validation, incidents, uptime, retention cap, pause/resume/delete, atomic persistence and the SSRF guard.

## Structure

```
day23-uptime-monitor/
├── src/
│   ├── server.js      # entry point, env loading, graceful shutdown
│   ├── app.js         # Express routes + error handling
│   ├── monitor.js     # scheduler, incidents, uptime stats
│   ├── checker.js     # single HTTP check (timing, timeout)
│   ├── validate.js    # input validation + SSRF guard
│   ├── store.js       # JSON file store, atomic writes
│   └── config.js      # env config
├── public/            # dashboard (index.html, app.js, style.css)
├── test/monitor.test.js
├── .env.example
└── package.json
```

## License

MIT — see [../LICENSE](../LICENSE).
