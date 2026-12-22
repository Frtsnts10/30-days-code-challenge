# 🧰 Redis Cache Dashboard — Day 22 / 30

A phpMyAdmin-style web dashboard for Redis. A single Go binary (REST API + embedded Vue 3 UI) lets you browse keys, inspect and edit values, set TTLs, switch databases, flush a DB and see server stats.

- **Keys**: `SCAN` with glob pattern and "Load more" pagination (never uses `KEYS`), type badge and TTL per key
- **Inspect**: string, hash, list, set and sorted set with type, TTL, element count, memory usage and encoding
- **Create / edit / delete** keys of all five types (edit is an atomic `MULTI/EXEC` replace), set or remove a TTL
- **Flush DB** only after typing `FLUSH` to confirm (the API also requires `{"confirm":"FLUSH"}`)
- **Server info** (version, uptime, memory, clients, hit rate, keyspace) and a **DB switcher** (0–N, with key counts)
- Dark / light mode, responsive layout, optional HTTP Basic auth
- Works offline: Vue is vendored (`web/vue.global.prod.js`, Vue 3.5.13), no build step, assets are embedded with `go:embed`

## Prerequisites

- Docker + Docker Compose **or** Go 1.22+ and a reachable Redis server

## Clone

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day22-redis-cache-dashboard
```

## Run

### With Docker (Redis + dashboard)

```bash
cp .env.example .env      # optional: set DASH_USER / DASH_PASSWORD, PORT, ...
docker compose up --build
```

Open <http://localhost:8080>.

### Without Docker

```bash
go build -o redisdash .
REDIS_ADDR=localhost:6379 ./redisdash
# 2026/12/22 10:00:00 Redis dashboard on :8080 -> redis localhost:6379
```

### Tests

The tests start a throw-away `redis-server` on port 6391 (needs `redis-server` on `PATH`), or use your own with `REDIS_TEST_ADDR=host:port` (they write to DBs 13–15 and **flush them**).

```bash
go test ./...
```

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `REDIS_ADDR` | `localhost:6379` | Redis `host:port` |
| `REDIS_USERNAME` / `REDIS_PASSWORD` | empty | Redis ACL credentials |
| `LISTEN_ADDR` | `:8080` | HTTP listen address |
| `DASH_USER` / `DASH_PASSWORD` | empty | Enable Basic auth when **both** are set (a warning is logged otherwise) |
| `PORT` | `8080` | Host port published by docker compose |

> The dashboard can delete data. Set `DASH_USER`/`DASH_PASSWORD` and don't expose it to the internet without TLS in front.

## REST API

All endpoints take `db` (0–255, default 0) and return JSON; errors look like `{"error":"friendly message"}`.

```bash
$ curl -s 'localhost:8080/api/keys?pattern=user:*&count=2'
{"cursor":"0","dbSize":64,"keys":[{"key":"user:1","type":"hash","ttl":-1}]}

$ curl -s 'localhost:8080/api/key?key=user:1'
{"bytes":80,"encoding":"listpack","key":"user:1","size":2,"truncated":false,"ttl":-1,"type":"hash","value":{"email":"ana@example.com","name":"Ana"}}

$ curl -s -X PUT localhost:8080/api/key -d '{"key":"greeting","type":"string","value":"hi","ttl":60,"create":true}'
{"ok":true}

$ curl -s -X POST localhost:8080/api/flush -d '{"confirm":"nope"}'
{"error":"confirmation required: send {\"confirm\":\"FLUSH\"}"}
```

| Method & path | Purpose |
|---|---|
| `GET /api/info` | server stats, keyspace, database count |
| `GET /api/keys?pattern=&cursor=&count=` | one page of `SCAN` results (`cursor":"0"` = finished) |
| `GET /api/key?key=` | value + type/TTL/size (collections are capped at 1000 elements, `truncated` tells you) |
| `PUT /api/key` | create (`"create":true` → 409 if it exists) or replace `{key,type,value,ttl}` |
| `DELETE /api/key?key=` | delete |
| `PUT /api/ttl` | `{key,ttl}` seconds, `ttl<=0` removes the expiry |
| `POST /api/flush` | `{db,confirm:"FLUSH"}` |

Value shapes: string `"text"`, hash `{"f":"v"}`, list/set `["a","b"]`, zset `[{"member":"a","score":1.5}]`.

## Folder structure

```
day22-redis-cache-dashboard/
├── main.go                # config, Basic auth, embedded static files
├── server.go              # REST API (go-redis)
├── server_test.go         # tests against a real redis-server
├── web/
│   ├── index.html         # Vue 3 template
│   ├── app.js             # Vue app (no build step)
│   ├── style.css          # responsive + dark mode
│   └── vue.global.prod.js # vendored Vue 3.5.13
├── Dockerfile             # multi-stage, static binary, non-root
├── docker-compose.yml     # redis + dashboard
├── .env.example
└── go.mod / go.sum
```

## Limitations

- Binary-unsafe values are shown as text (invalid UTF-8 may render replacement characters).
- Streams and module types are listed but not viewable/editable.
- Editing replaces the whole value; collections with more than 1000 elements are view-only.

## License

MIT — see [../LICENSE](../LICENSE).
