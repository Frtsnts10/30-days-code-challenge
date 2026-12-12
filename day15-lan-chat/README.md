# 💬 LAN Chat — Day 15 / 30

A local-network group chat: a small threaded TCP server plus a modern dark-mode desktop client built with CustomTkinter. Chat bubbles, live "Online" list, join/leave notices and friendly errors.

## Features

- Server and GUI client in one package (`python -m lanchat server|gui`)
- Line-delimited JSON protocol with validation (nickname rules, 1000-char messages, 8 KB line limit)
- Unique nicknames (case-insensitive), live user list, join/leave notifications
- Friendly errors: unknown host, unreachable server, nickname taken, server went away
- Server prints the LAN address to share; idle connections are dropped after 5 minutes

## Prerequisites

Python 3.9+ with Tkinter. On Debian/Ubuntu: `sudo apt install python3-tk` (bundled on Windows/macOS python.org installers).

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day15-lan-chat
pip install -r requirements.txt
```

## Usage

On one machine, start the server:

```bash
python -m lanchat server            # optional: --host 0.0.0.0 --port 5050
```

```
LAN Chat server running  ->  share this address: 192.168.1.23:5050  (Ctrl+C to stop)
02:17:03 + alice joined from 192.168.1.23
02:17:09 + bob joined from 192.168.1.40
```

On every machine (including the server's), open the chat window and enter nickname + server IP:

```bash
python -m lanchat gui --host 192.168.1.23 --nick bob
```

Allow TCP port 5050 through the firewall on the server machine.

## Tests

```bash
python -m unittest discover -s tests    # 7 tests: protocol, broadcast, duplicate nick, errors
```

## Structure

```
day15-lan-chat/
├── lanchat/
│   ├── __main__.py   # CLI entry (server / gui)
│   ├── protocol.py   # framing + validation
│   ├── server.py     # threaded TCP server
│   ├── client.py     # network client (event queue)
│   └── gui.py        # CustomTkinter UI
├── tests/test_chat.py
├── requirements.txt
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
