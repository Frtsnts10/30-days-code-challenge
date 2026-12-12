"""Entry point: `python -m lanchat server|gui`."""

import argparse
import sys
import time

from . import DEFAULT_PORT, __version__


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="lanchat", description="Local LAN chat (Day 15 / 30)")
    p.add_argument("--version", action="version", version=f"lanchat {__version__}")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("server", help="run the chat server")
    s.add_argument("--host", default="0.0.0.0")
    s.add_argument("--port", type=int, default=DEFAULT_PORT)
    g = sub.add_parser("gui", help="open the chat window")
    g.add_argument("--host", default="127.0.0.1")
    g.add_argument("--port", type=int, default=DEFAULT_PORT)
    g.add_argument("--nick", default="")
    a = p.parse_args(argv)

    if not 1 <= a.port <= 65535:
        print("error: port must be 1-65535", file=sys.stderr)
        return 2

    if a.cmd == "server":
        from .server import ChatServer, local_ip
        try:
            srv = ChatServer(a.host, a.port, log=lambda m: print(time.strftime("%H:%M:%S"), m, flush=True))
        except OSError as exc:
            print(f"error: cannot listen on {a.host}:{a.port} ({exc.strerror or exc})", file=sys.stderr)
            return 1
        print(f"\033[1;32mLAN Chat server running\033[0m  ->  share this address: \033[1m{local_ip()}:{srv.port}\033[0m  (Ctrl+C to stop)")
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            print("\nbye")
        finally:
            srv.stop()
        return 0

    try:
        from .gui import run
    except ImportError as exc:
        print(f"error: {exc}\nInstall dependencies with: pip install -r requirements.txt "
              "(Linux also needs python3-tk)", file=sys.stderr)
        return 1
    run(a.host, a.port, a.nick)
    return 0


if __name__ == "__main__":
    sys.exit(main())
