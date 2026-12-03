"""Command-line interface: sub-commands for scripting + an interactive menu."""

from __future__ import annotations

import argparse
import getpass
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import List, Optional

from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from . import __version__
from .generator import GeneratorError, generate_password, generate_pin, strength
from .vault import (EntryExists, EntryNotFound, Vault, VaultError, WrongPasswordError,
                    default_vault_path)

console = Console()
err = Console(stderr=True)

STRENGTH_COLORS = {"Very weak": "red", "Weak": "red", "Fair": "yellow",
                   "Strong": "green", "Very strong": "bold green"}


# ---------- helpers ----------
def copy_to_clipboard(text: str) -> bool:
    """Best-effort clipboard copy using common OS tools. Returns True on success."""
    candidates = [["pbcopy"], ["clip"], ["wl-copy"], ["xclip", "-selection", "clipboard"],
                  ["xsel", "--clipboard", "--input"]]
    for cmd in candidates:
        if shutil.which(cmd[0]):
            try:
                subprocess.run(cmd, input=text.encode("utf-8"), check=True, timeout=5,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return True
            except (subprocess.SubprocessError, OSError):
                continue
    return False


def ask_master(prompt: str = "Master password: ") -> str:
    env = os.environ.get("PWVAULT_MASTER")
    if env:
        return env
    if not sys.stdin.isatty():
        raise VaultError("No terminal available. Set PWVAULT_MASTER for non-interactive use.")
    return getpass.getpass(prompt)


def ask_new_master() -> str:
    env = os.environ.get("PWVAULT_MASTER")
    if env:
        return env
    if not sys.stdin.isatty():
        raise VaultError("No terminal available. Set PWVAULT_MASTER for non-interactive use.")
    first = getpass.getpass("Choose a master password (min 8 chars): ")
    if first != getpass.getpass("Repeat master password: "):
        raise VaultError("The passwords do not match.")
    return first


def open_vault(path: Path) -> Vault:
    return Vault.open(path, ask_master())


def show_strength(pw: str) -> str:
    label, bits = strength(pw)
    return f"[{STRENGTH_COLORS[label]}]{label}[/] ({bits:.0f} bits)"


def entries_table(entries) -> Table:
    t = Table(box=box.ROUNDED, header_style="bold cyan", title_style="bold")
    t.add_column("Name", style="bold")
    t.add_column("Username")
    t.add_column("URL", overflow="fold")
    t.add_column("Updated", style="dim")
    for e in entries:
        t.add_row(e.name, e.username or "-", e.url or "-",
                  time.strftime("%Y-%m-%d", time.localtime(e.updated)))
    return t


def print_entry(entry, reveal: bool) -> None:
    pw = entry.password if reveal else "•" * 12
    body = (f"[bold]Username:[/] {entry.username or '-'}\n"
            f"[bold]Password:[/] {pw}\n"
            f"[bold]URL:[/]      {entry.url or '-'}\n"
            f"[bold]Notes:[/]    {entry.notes or '-'}\n"
            f"[bold]Strength:[/] {show_strength(entry.password)}")
    console.print(Panel(body, title=f"🔑 {entry.name}", border_style="cyan", expand=False))


# ---------- sub-commands ----------
def cmd_generate(a) -> int:
    try:
        if a.pin:
            pw = generate_pin(a.length if a.length != 20 else 6)
        else:
            pw = generate_password(a.length, not a.no_lower, not a.no_upper,
                                   not a.no_digits, not a.no_symbols, a.avoid_ambiguous)
    except GeneratorError as exc:
        raise VaultError(str(exc))
    if a.plain:
        print(pw)
        return 0
    console.print(Panel(f"[bold]{pw}[/]", title="Generated password", border_style="green", expand=False))
    console.print(f"Strength: {show_strength(pw)}")
    if a.copy:
        console.print("📋 Copied to clipboard." if copy_to_clipboard(pw)
                      else "[yellow]No clipboard tool found; copy it manually.[/]")
    return 0


def cmd_init(a) -> int:
    if a.vault.exists():
        raise VaultError(f"A vault already exists at {a.vault}.")
    Vault.create(a.vault, ask_new_master())
    console.print(f"✅ Vault created at [bold]{a.vault}[/]")
    return 0


def cmd_add(a) -> int:
    v = open_vault(a.vault)
    pw = a.password
    if pw is None:
        pw = generate_password(a.length) if a.generate else getpass.getpass("Entry password: ")
    v.add(a.name, a.username or "", pw, a.url or "", a.notes or "", overwrite=a.force)
    console.print(f"✅ Saved [bold]{a.name}[/] — strength {show_strength(pw)}")
    if a.generate:
        console.print(f"Generated password: [bold]{pw}[/]")
    return 0


def cmd_list(a) -> int:
    v = open_vault(a.vault)
    entries = v.search(a.search) if a.search else sorted(v.entries.values(), key=lambda e: e.name.lower())
    if not entries:
        console.print("[yellow]No entries found.[/]")
        return 0
    console.print(entries_table(entries))
    console.print(f"[dim]{len(entries)} entr{'y' if len(entries) == 1 else 'ies'}[/]")
    return 0


def cmd_get(a) -> int:
    v = open_vault(a.vault)
    entry = v.get(a.name)
    if a.plain:
        print(entry.password)
        return 0
    print_entry(entry, a.show)
    if a.copy:
        console.print("📋 Password copied to clipboard." if copy_to_clipboard(entry.password)
                      else "[yellow]No clipboard tool found; use --show.[/]")
    return 0


def cmd_edit(a) -> int:
    v = open_vault(a.vault)
    pw = generate_password(a.length) if a.generate else a.password
    v.update(a.name, username=a.username, password=pw, url=a.url, notes=a.notes)
    console.print(f"✅ Updated [bold]{a.name}[/]")
    if a.generate:
        console.print(f"New password: [bold]{pw}[/]")
    return 0


def cmd_delete(a) -> int:
    v = open_vault(a.vault)
    v.get(a.name)
    if not a.yes:
        if not sys.stdin.isatty() or input(f"Delete '{a.name}'? [y/N] ").strip().lower() != "y":
            console.print("Cancelled.")
            return 1
    v.delete(a.name)
    console.print(f"🗑️  Deleted [bold]{a.name}[/]")
    return 0


def cmd_passwd(a) -> int:
    v = open_vault(a.vault)
    if not sys.stdin.isatty() and not os.environ.get("PWVAULT_NEW_MASTER"):
        raise VaultError("Set PWVAULT_NEW_MASTER for non-interactive use.")
    new = os.environ.get("PWVAULT_NEW_MASTER")
    if not new:
        new = getpass.getpass("New master password: ")
        if new != getpass.getpass("Repeat new master password: "):
            raise VaultError("The passwords do not match.")
    v.change_master(new)
    console.print("✅ Master password changed and vault re-encrypted.")
    return 0


def cmd_menu(a) -> int:
    try:
        import questionary
    except ImportError:
        raise VaultError("Interactive mode needs 'questionary' (pip install -r requirements.txt).")
    if not sys.stdin.isatty():
        raise VaultError("Interactive mode needs a terminal. Use a sub-command, see --help.")
    console.print(Panel.fit("[bold cyan]🔐 PwVault[/]  ·  Day 6 / 30", border_style="cyan"))
    if not a.vault.exists():
        if not questionary.confirm(f"No vault at {a.vault}. Create one?", default=True).ask():
            return 1
        v = Vault.create(a.vault, ask_new_master())
        console.print("✅ Vault created.")
    else:
        v = open_vault(a.vault)
    actions = ["Generate a password", "Add entry", "View entry", "Search / list entries",
               "Edit entry", "Delete entry", "Change master password", "Quit"]
    while True:
        choice = questionary.select("What would you like to do?", choices=actions).ask()
        if choice is None or choice == "Quit":
            console.print("👋 Vault locked. Bye!")
            return 0
        try:
            _menu_action(questionary, v, choice)
        except VaultError as exc:
            err.print(f"[red]✖ {exc}[/]")


def _pick(q, v: Vault, message: str) -> Optional[str]:
    names = v.names()
    if not names:
        console.print("[yellow]The vault is empty.[/]")
        return None
    return q.select(message, choices=names).ask()


def _menu_action(q, v: Vault, choice: str) -> None:
    if choice == "Generate a password":
        length = int(q.text("Length:", default="20",
                            validate=lambda s: s.isdigit() and 4 <= int(s) <= 256 or "Enter 4-256").ask() or 20)
        kinds = q.checkbox("Character types:", choices=[
            q.Choice("lowercase", checked=True), q.Choice("UPPERCASE", checked=True),
            q.Choice("digits", checked=True), q.Choice("symbols", checked=True),
            q.Choice("avoid ambiguous (Il1O0)")]).ask() or []
        try:
            pw = generate_password(length, "lowercase" in kinds, "UPPERCASE" in kinds, "digits" in kinds,
                                   "symbols" in kinds, "avoid ambiguous (Il1O0)" in kinds)
        except GeneratorError as exc:
            raise VaultError(str(exc))
        console.print(Panel(f"[bold]{pw}[/]", title="Generated", border_style="green", expand=False))
        console.print(f"Strength: {show_strength(pw)}")
        if q.confirm("Save it as a new entry?", default=False).ask():
            _menu_add(q, v, pw)
    elif choice == "Add entry":
        _menu_add(q, v, None)
    elif choice == "View entry":
        name = _pick(q, v, "Which entry?")
        if name:
            e = v.get(name)
            print_entry(e, False)
            if q.confirm("Reveal password?", default=False).ask():
                print_entry(e, True)
            if q.confirm("Copy password to clipboard?", default=False).ask():
                console.print("📋 Copied." if copy_to_clipboard(e.password) else "[yellow]No clipboard tool.[/]")
    elif choice == "Search / list entries":
        term = q.text("Search (empty = all):").ask() or ""
        hits = v.search(term) if term else sorted(v.entries.values(), key=lambda e: e.name.lower())
        console.print(entries_table(hits) if hits else "[yellow]No entries found.[/]")
    elif choice == "Edit entry":
        name = _pick(q, v, "Which entry?")
        if name:
            e = v.get(name)
            user = q.text("Username:", default=e.username).ask()
            url = q.text("URL:", default=e.url).ask()
            notes = q.text("Notes:", default=e.notes).ask()
            pw = None
            if q.confirm("Change the password?", default=False).ask():
                pw = (generate_password(20) if q.confirm("Generate a new one?", default=True).ask()
                      else q.password("New password:").ask())
            v.update(name, username=user, url=url, notes=notes, password=pw)
            console.print("✅ Updated.")
    elif choice == "Delete entry":
        name = _pick(q, v, "Which entry?")
        if name and q.confirm(f"Really delete '{name}'?", default=False).ask():
            v.delete(name)
            console.print("🗑️  Deleted.")
    elif choice == "Change master password":
        new = q.password("New master password:").ask()
        if new and new == q.password("Repeat:").ask():
            v.change_master(new)
            console.print("✅ Master password changed.")
        else:
            console.print("[yellow]Cancelled (empty or mismatched).[/]")


def _menu_add(q, v: Vault, pw: Optional[str]) -> None:
    name = q.text("Entry name (e.g. github):").ask()
    if not name:
        return
    user = q.text("Username / email:").ask() or ""
    url = q.text("URL:").ask() or ""
    if pw is None:
        pw = (generate_password(20) if q.confirm("Generate a strong password?", default=True).ask()
              else q.password("Password:").ask())
    notes = q.text("Notes:").ask() or ""
    try:
        v.add(name, user, pw or "", url, notes)
    except EntryExists:
        if q.confirm("Entry exists. Overwrite?", default=False).ask():
            v.add(name, user, pw or "", url, notes, overwrite=True)
        else:
            return
    console.print(f"✅ Saved [bold]{name}[/] — strength {show_strength(pw or '')}")


# ---------- parser ----------
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="pwvault", description="Password generator & encrypted vault.")
    p.add_argument("--version", action="version", version=f"pwvault {__version__}")
    p.add_argument("-f", "--vault", type=Path, default=None,
                   help="vault file (default: $PWVAULT_FILE or ~/.pwvault/vault.enc)")
    sub = p.add_subparsers(dest="command")

    g = sub.add_parser("generate", aliases=["gen"], help="generate a random password")
    g.add_argument("-l", "--length", type=int, default=20)
    g.add_argument("--no-lower", action="store_true")
    g.add_argument("--no-upper", action="store_true")
    g.add_argument("--no-digits", action="store_true")
    g.add_argument("--no-symbols", action="store_true")
    g.add_argument("--avoid-ambiguous", action="store_true", help="skip look-alike chars (Il1O0)")
    g.add_argument("--pin", action="store_true", help="numeric PIN (default length 6)")
    g.add_argument("-c", "--copy", action="store_true")
    g.add_argument("--plain", action="store_true", help="print only the password")
    g.set_defaults(func=cmd_generate)

    sub.add_parser("init", help="create a new vault").set_defaults(func=cmd_init)

    a = sub.add_parser("add", help="add an entry")
    a.add_argument("name")
    a.add_argument("-u", "--username")
    a.add_argument("-p", "--password", help="(visible in shell history; omit to be prompted)")
    a.add_argument("-g", "--generate", action="store_true", help="generate the password")
    a.add_argument("-l", "--length", type=int, default=20)
    a.add_argument("--url")
    a.add_argument("--notes")
    a.add_argument("--force", action="store_true", help="overwrite an existing entry")
    a.set_defaults(func=cmd_add)

    l = sub.add_parser("list", aliases=["ls"], help="list / search entries")
    l.add_argument("search", nargs="?")
    l.set_defaults(func=cmd_list)

    gt = sub.add_parser("get", help="show an entry")
    gt.add_argument("name")
    gt.add_argument("-s", "--show", action="store_true", help="reveal the password")
    gt.add_argument("-c", "--copy", action="store_true")
    gt.add_argument("--plain", action="store_true", help="print only the password")
    gt.set_defaults(func=cmd_get)

    e = sub.add_parser("edit", help="edit an entry")
    e.add_argument("name")
    e.add_argument("-u", "--username")
    e.add_argument("-p", "--password")
    e.add_argument("-g", "--generate", action="store_true")
    e.add_argument("-l", "--length", type=int, default=20)
    e.add_argument("--url")
    e.add_argument("--notes")
    e.set_defaults(func=cmd_edit)

    d = sub.add_parser("delete", aliases=["rm"], help="delete an entry")
    d.add_argument("name")
    d.add_argument("-y", "--yes", action="store_true")
    d.set_defaults(func=cmd_delete)

    sub.add_parser("passwd", help="change the master password").set_defaults(func=cmd_passwd)
    sub.add_parser("menu", help="interactive menu (default)").set_defaults(func=cmd_menu)
    return p


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.vault is None:
        args.vault = default_vault_path()
    if not getattr(args, "func", None):
        args.func = cmd_menu
    try:
        return args.func(args)
    except WrongPasswordError as exc:
        err.print(f"[red]✖ {exc}[/]")
        return 2
    except (EntryNotFound, EntryExists) as exc:
        err.print(f"[red]✖ {exc}[/]" + (" Use --force to overwrite." if isinstance(exc, EntryExists) else ""))
        return 3
    except VaultError as exc:
        err.print(f"[red]✖ {exc}[/]")
        return 1
    except (KeyboardInterrupt, EOFError):
        err.print("\n[yellow]Cancelled.[/]")
        return 130


if __name__ == "__main__":
    sys.exit(main())
