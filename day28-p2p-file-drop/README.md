# 📡 P2P File Drop — Day 28 / 30

A tiny local web app for sending files between devices on the same Wi-Fi (think Snapdrop, but self-hosted). Run it on one machine, open the printed address on your phone or laptop, drop files, and download them from any other device. **Python standard library only: no dependencies to install.**

- Drag & drop or tap-to-pick, multiple files, live per-file upload progress
- Shared list refreshes automatically on every device; download or delete any file
- Streams uploads straight to disk (large files do not fill RAM), atomic writes, no half-finished files
- Safe by design: file names are sanitised (no path traversal), duplicates get ` (2)` suffixes, upload size limit, optional auto-delete (`--ttl`)
- Responsive, automatic dark mode, no external CDN (works fully offline)

## Prerequisites

- Python 3.9+ (nothing else to install)
- All devices connected to the same network

## Install & run

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day28-p2p-file-drop
python3 run.py
```

Example output:

```
📡 File Drop is running  (Ctrl+C to stop)
  Folder : /home/me/30-days-code-challenge/day28-p2p-file-drop/drop   Limit: 2.0 GB
  Local  : http://localhost:8080
  Wi-Fi  : http://192.168.1.23:8080   ← open this on your other devices
```

Open the **Wi-Fi** address on another device (if it does not load, allow Python/port 8080 through your firewall).

### Options

| Option | Default | Meaning |
|---|---|---|
| `-p, --port` | `8080` | Port to listen on |
| `--host` | `0.0.0.0` | Bind address (`127.0.0.1` = this machine only) |
| `-d, --dir` | `./drop` | Where shared files are stored |
| `--max-size` | `2g` | Max upload size (`500m`, `2g`, …) |
| `--ttl MIN` | off | Auto-delete files older than MIN minutes |
| `-v, --verbose` | off | Log every request |

### API (curl)

```bash
curl -X POST -H "X-Filename: notes.txt" --data-binary @notes.txt http://localhost:8080/api/upload
# {"name": "notes.txt"}
curl http://localhost:8080/api/files
# {"files": [{"name": "notes.txt", "size": 6, "modified": 1797560218.45}], "max_size": 2147483648}
curl -O http://localhost:8080/files/notes.txt
curl -X DELETE http://localhost:8080/api/files/notes.txt
```

## Tests

```bash
python3 -m unittest discover -s tests
```

## Project structure

```
day28-p2p-file-drop/
├── run.py                 # entry point
├── filedrop/
│   ├── cli.py             # argument parsing, coloured startup banner
│   ├── server.py          # threaded HTTP server and routes
│   ├── storage.py         # sanitising, streamed saving, listing, TTL cleanup
│   └── static/index.html  # single-page UI
└── tests/test_filedrop.py
```

## Security note

There is no login: anyone on your network who knows the address can upload, download and delete. Use it on networks you trust, and stop it (Ctrl+C) when finished.

## License

MIT, see [../LICENSE](../LICENSE).
