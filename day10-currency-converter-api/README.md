# 💱 Currency Converter API

> **Day 10 / 30 — Daily Coding Project** · Go · API, Data & Web Utilities

A small, production-minded REST API that converts amounts between ~160 currencies. It fetches live rates from a free upstream provider, caches them in memory, rate-limits every client and answers with clean, structured JSON. Standard library only — no third-party Go modules.

## ✨ Features

| | |
|---|---|
| 💱 **Conversion** | One source currency → many targets in one call, any-to-any cross rates computed from a USD table |
| 🧠 **Caching** | In-memory cache with TTL (default 1 h); concurrent requests share a single upstream fetch |
| 🛟 **Resilient** | Upstream retries with backoff; if the provider is down, the last known rates are served with `"stale": true` |
| 🚦 **Rate limiting** | Per-IP token bucket (default 60 req/min, burst 20) with `X-RateLimit-*` and `Retry-After` headers |
| 🧾 **Structured JSON** | Every response, including errors (`{"error":{"code","message"}}`), is JSON; request logs are JSON too (`log/slog`) |
| 🛡️ **Validation** | Currency codes, amounts (no NaN/negative/huge), max 20 targets, only `GET` allowed, CORS enabled |
| 🔌 **Operations** | Graceful shutdown, `/health`, `/api/v1/stats`, request IDs, panic recovery |

## 📋 Prerequisites

- **Go 1.22+** (`go version`)
- Internet access to the rate provider (default: [open.er-api.com](https://www.exchangerate-api.com/docs/free), no API key needed)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day10-currency-converter-api

go build -o currency-api ./cmd/currency-api
./currency-api                 # listens on :8080
```

`go run ./cmd/currency-api --port 9000` works too. There are no dependencies to install.

## ⚙️ Configuration

Environment variables (see `.env.example`); flags override them.

| Variable | Flag | Default | Meaning |
|---|---|---|---|
| `PORT` | `--port` | `8080` | Port to listen on |
| `UPSTREAM_URL` | `--upstream` | `https://open.er-api.com/v6/latest/%s` | Provider URL; `%s` becomes `USD` |
| `UPSTREAM_API_KEY` | – | _empty_ | Sent as `Authorization: Bearer …` if set |
| `CACHE_TTL` | `--cache-ttl` | `1h` | How long rates stay fresh |
| `RATE_LIMIT` | `--rate-limit` | `60` | Requests/minute per IP (`0` disables) |
| `RATE_BURST` | `--rate-burst` | `20` | Burst size per IP |
| `TRUST_PROXY` | `--trust-proxy` | `false` | Use `X-Forwarded-For` (only behind your own proxy) |

The provider must answer `{"result":"success","rates":{"USD":1,"EUR":0.92,…}}`.

## 🚀 How to Use

| Endpoint | Description |
|---|---|
| `GET /` | List of endpoints |
| `GET /health` | Liveness check (not rate-limited) |
| `GET /api/v1/currencies` | Supported currency codes |
| `GET /api/v1/rates?base=EUR` | All rates for a base (default `USD`) |
| `GET /api/v1/convert?from=USD&to=IDR,EUR&amount=100` | Convert; `amount` defaults to 1 |
| `GET /api/v1/stats` | Cache hit/miss counters, uptime |

### Convert

```bash
curl 'localhost:8080/api/v1/convert?from=USD&to=IDR,EUR&amount=100'
```

```json
{
  "amount": 100,
  "cached": true,
  "from": "USD",
  "rates_updated_at": "2023-11-14T22:13:20Z",
  "results": [
    { "to": "IDR", "rate": 15800.5, "result": 1580050 },
    { "to": "EUR", "rate": 0.92, "result": 92 }
  ],
  "stale": false
}
```

### Errors

```bash
curl -i 'localhost:8080/api/v1/convert?from=USD&to=XXX'     # 400
```

```json
{ "error": { "code": "unknown_currency", "message": "unknown currency: XXX" } }
```

| Status | `error.code` | When |
|---|---|---|
| 400 | `invalid_parameter` / `unknown_currency` | Bad code, amount or missing parameter |
| 404 / 405 | `not_found` / `method_not_allowed` | Unknown path / non-GET method |
| 429 | `rate_limited` | Bucket empty — see `Retry-After` header |
| 503 | `rates_unavailable` | Provider down and nothing cached yet |

After the burst is used up, a client sees e.g. `200 200 200 200 200 429` with
`Retry-After: 1`, `X-RateLimit-Limit: 5`, `X-RateLimit-Remaining: 0`.

## 🧪 Tests

```bash
go test -race ./...
```

Covers the token bucket (burst, refill, isolation, cleanup), the rate cache (TTL, retries, stale-on-error, bad data) and the HTTP layer (conversion maths, validation, 404/405/429/503, CORS) against mock upstream servers.

## 🗂️ Structure

```
day10-currency-converter-api/
├── cmd/currency-api/main.go      # entry point, graceful shutdown
├── internal/
│   ├── api/                      # handlers + middleware (+ tests)
│   ├── config/                   # env + flag loading and validation
│   ├── ratelimit/                # token bucket limiter (+ tests)
│   └── rates/                    # upstream client, cache, cross rates (+ tests)
├── .env.example
├── go.mod
└── README.md
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
