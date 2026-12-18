"""Command-line entry point."""
import argparse
import sys
import threading

from . import __version__
from .server import DropServer, lan_ips, start_cleanup
from .storage import Storage, human

C = "\033[36m"; G = "\033[32m"; Y = "\033[33m"; R = "\033[31m"; B = "\033[1m"; X = "\033[0m"


def parse_size(text):
    units = {"k": 1024, "m": 1024**2, "g": 1024**3}
    t = text.strip().lower().rstrip("b")
    try:
        n = float(t[:-1]) * units[t[-1]] if t and t[-1] in units else float(t)
    except ValueError:
        raise argparse.ArgumentTypeError(f"invalid size: {text!r} (examples: 500m, 2g)")
    if n <= 0:
        raise argparse.ArgumentTypeError("size must be positive")
    return int(n)


def build_parser():
    p = argparse.ArgumentParser(prog="filedrop", description="Share files across devices on the same Wi-Fi.")
    p.add_argument("-p", "--port", type=int, default=8080, help="port (default 8080)")
    p.add_argument("--host", default="0.0.0.0", help="bind address (default 0.0.0.0 = whole LAN)")
    p.add_argument("-d", "--dir", default="drop", help="storage folder (default ./drop)")
    p.add_argument("--max-size", type=parse_size, default=parse_size("2g"), help="max upload size (default 2g)")
    p.add_argument("--ttl", type=int, default=0, metavar="MIN", help="auto-delete files older than MIN minutes (default: keep)")
    p.add_argument("-v", "--verbose", action="store_true", help="log every request")
    p.add_argument("--version", action="version", version=f"filedrop {__version__}")
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    if not 0 < args.port < 65536:
        print(f"{R}Error:{X} port must be between 1 and 65535.", file=sys.stderr)
        return 2
    try:
        storage = Storage(args.dir, args.max_size)
        server = DropServer((args.host, args.port), storage, args.verbose)
    except OSError as exc:
        hint = " (is another program using this port? try --port 8081)" if exc.errno in (98, 48, 10048) else ""
        print(f"{R}Error:{X} cannot start: {exc.strerror}{hint}", file=sys.stderr)
        return 1

    stop = threading.Event()
    start_cleanup(storage, args.ttl * 60, stop)
    port = server.server_address[1]
    print(f"\n{B}{C}📡 File Drop{X} is running  {Y}(Ctrl+C to stop){X}")
    print(f"  Folder : {storage.root}   Limit: {human(args.max_size)}")
    print(f"  Local  : {G}http://localhost:{port}{X}")
    for ip in (lan_ips() if args.host in ("0.0.0.0", "") else [args.host]):
        print(f"  Wi-Fi  : {G}{B}http://{ip}:{port}{X}   ← open this on your other devices")
    print(f"{Y}Anyone on this network can access this page. Use only on networks you trust.{X}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print(f"\n{C}Bye!{X}")
    finally:
        stop.set()
        server.server_close()
    return 0
