# Ngrok-clone Lite — Day 27 / 30

A tiny, dependency-free (Go standard library only) **reverse TCP tunnel**. Run the relay on a server with a public IP, run the client next to your local service, and anyone can reach that service through `server-ip:public-port` — no router port-forwarding needed.

## How it works

1. The **client** opens a *control* connection to the relay (`tunnel server`) and authenticates with a shared token (constant-time compare).
2. The relay opens a public port (requested or auto-picked from an allowed range) and replies with it.
3. For every visitor on that public port, the relay sends `{"type":"conn","id":…}` over the control link. The client dials your local service **and** opens a fresh *data* connection back to the relay, tagged with that id; the relay then pipes the two sockets together (full duplex, half-close aware).
4. Heartbeats every 15 s detect dead links; the client reconnects with exponential backoff (1 s → 30 s). Bad token / refused port are fatal and exit immediately with a clear message.

Works for any TCP protocol (HTTP, SSH, databases…). Traffic is **not encrypted** between client and relay — put it behind a VPN/TLS or use it for non-sensitive traffic.

## Prerequisites

Go 1.22+ (no third-party modules).

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day27-ngrok-clone-lite
go build -o tunnel .
cp .env.example .env   # optional; then: export TUNNEL_TOKEN=...
```

## Usage

On the public server (open TCP ports 7000 and 20000-20100 in the firewall):

```bash
export TUNNEL_TOKEN='a-long-random-secret'
./tunnel server --control :7000 --ports 20000-20100
```

On your laptop (expose a local web app on port 3000):

```bash
export TUNNEL_TOKEN='a-long-random-secret'
./tunnel client --server my-vps.example.com:7000 --local 3000
```

Example output:

```
02:17:10 OK    relay listening on 0.0.0.0:7000 (public ports 20000-20100 on 0.0.0.0)
02:17:11 OK    tunnel up: 203.0.113.9:45864 -> public port 20000
02:17:11 OK    forwarding  my-vps.example.com:20000  ->  127.0.0.1:3000
02:17:12 INFO  conn 403a9e closed (1.6 KiB from local, 78 B to local)
```

Then `curl http://my-vps.example.com:20000/` reaches your local app.

| Flag | Command | Meaning |
|---|---|---|
| `--control` | server | control listen address (default `:7000`) |
| `--bind` | server | interface for public ports (default `0.0.0.0`) |
| `--ports` | server | allowed public port range (default `20000-20100`) |
| `--server` | client | relay `HOST:PORT` |
| `--local` | client | `3000`, `:3000` or `host:3000` |
| `--remote-port` | client | ask for a specific public port (0 = any) |
| `--no-reconnect` | client | exit when the link drops |
| `--token` | both | shared secret, or `TUNNEL_TOKEN` env (min 8 chars on the server) |

## Tests

```bash
go vet ./... && go test -race ./...
```

Covers end-to-end echo through the tunnel (5 concurrent connections × 300 KB), bad token, port out of range / already in use, address parsing and config validation.

## Structure

```
day27-ngrok-clone-lite/
├── main.go                      # CLI: server / client subcommands
├── internal/tunnel/
│   ├── proto.go                 # handshake messages, piping, keep-alive
│   ├── server.go                # relay: control, public listeners, data matching
│   ├── client.go                # client: control loop, reconnect, forwarding
│   └── tunnel_test.go
├── internal/ui/ui.go            # coloured logging, byte formatting
├── .env.example
├── go.mod
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
