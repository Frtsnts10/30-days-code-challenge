"""Encrypted vault: scrypt key derivation + Fernet (AES-128-CBC + HMAC-SHA256)."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

from cryptography.fernet import Fernet, InvalidToken

FORMAT_VERSION = 1
SCRYPT_N = 2 ** 15
SCRYPT_R = 8
SCRYPT_P = 1
MIN_MASTER_LENGTH = 8


class VaultError(Exception):
    """Base class for friendly vault errors."""


class WrongPasswordError(VaultError):
    pass


class CorruptVaultError(VaultError):
    pass


class EntryNotFound(VaultError):
    pass


class EntryExists(VaultError):
    pass


def default_vault_path() -> Path:
    env = os.environ.get("PWVAULT_FILE")
    if env:
        return Path(env).expanduser()
    return Path.home() / ".pwvault" / "vault.enc"


def _derive_key(master: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    raw = hashlib.scrypt(master.encode("utf-8"), salt=salt, n=n, r=r, p=p,
                         maxmem=256 * 1024 * 1024, dklen=32)
    return base64.urlsafe_b64encode(raw)


@dataclass
class Entry:
    name: str
    username: str = ""
    password: str = ""
    url: str = ""
    notes: str = ""
    created: float = field(default_factory=time.time)
    updated: float = field(default_factory=time.time)


class Vault:
    """An unlocked vault. Use Vault.create() or Vault.open()."""

    def __init__(self, path: Path, master: str, salt: bytes, entries: Dict[str, Entry],
                 kdf: Optional[dict] = None):
        self.path = Path(path)
        self._master = master
        self._salt = salt
        self._kdf = kdf or {"n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P}
        self.entries = entries

    # ----- construction -----
    @classmethod
    def create(cls, path: Path, master: str) -> "Vault":
        path = Path(path)
        if path.exists():
            raise VaultError(f"A vault already exists at {path}.")
        check_master(master)
        v = cls(path, master, secrets.token_bytes(16), {})
        v.save()
        return v

    @classmethod
    def open(cls, path: Path, master: str) -> "Vault":
        path = Path(path)
        if not path.exists():
            raise VaultError(f"No vault found at {path}. Create one with: pwvault init")
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
            salt = base64.b64decode(doc["salt"])
            kdf = doc["kdf"]
            token = doc["data"].encode("ascii")
            n, r, p = int(kdf["n"]), int(kdf["r"]), int(kdf["p"])
            if doc.get("version") != FORMAT_VERSION:
                raise CorruptVaultError("Unsupported vault version.")
        except CorruptVaultError:
            raise
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise CorruptVaultError(f"Vault file is unreadable or corrupt ({exc}).") from exc
        try:
            key = _derive_key(master, salt, n, r, p)
            plain = Fernet(key).decrypt(token)
        except InvalidToken:
            raise WrongPasswordError("Wrong master password (or the vault was tampered with).")
        except (ValueError, MemoryError) as exc:
            raise CorruptVaultError(f"Vault parameters are invalid ({exc}).") from exc
        try:
            raw = json.loads(plain.decode("utf-8"))
            entries = {k.lower(): Entry(**v) for k, v in raw["entries"].items()}
        except (ValueError, KeyError, TypeError) as exc:
            raise CorruptVaultError(f"Vault contents are invalid ({exc}).") from exc
        return cls(path, master, salt, entries, {"n": n, "r": r, "p": p})

    # ----- persistence -----
    def save(self) -> None:
        payload = {"entries": {k: vars(e) for k, e in self.entries.items()}}
        key = _derive_key(self._master, self._salt, self._kdf["n"], self._kdf["r"], self._kdf["p"])
        token = Fernet(key).encrypt(json.dumps(payload).encode("utf-8")).decode("ascii")
        doc = {
            "version": FORMAT_VERSION,
            "kdf": {"name": "scrypt", **self._kdf},
            "salt": base64.b64encode(self._salt).decode("ascii"),
            "data": token,
        }
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=str(self.path.parent), prefix=".vault-", suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    json.dump(doc, fh)
                try:
                    os.chmod(tmp, 0o600)
                except OSError:
                    pass
                os.replace(tmp, self.path)  # atomic: never leaves a half-written vault
            except BaseException:
                if os.path.exists(tmp):
                    os.unlink(tmp)
                raise
        except OSError as exc:
            raise VaultError(f"Could not write vault to {self.path}: {exc.strerror or exc}") from exc

    # ----- operations -----
    def names(self) -> List[str]:
        return sorted(e.name for e in self.entries.values())

    def get(self, name: str) -> Entry:
        try:
            return self.entries[name.strip().lower()]
        except KeyError:
            raise EntryNotFound(f"No entry named '{name}'.") from None

    def add(self, name: str, username: str, password: str, url: str = "", notes: str = "",
            overwrite: bool = False) -> Entry:
        name = name.strip()
        if not name:
            raise VaultError("Entry name cannot be empty.")
        if not password:
            raise VaultError("Password cannot be empty.")
        key = name.lower()
        if key in self.entries and not overwrite:
            raise EntryExists(f"An entry named '{name}' already exists.")
        entry = Entry(name, username, password, url, notes)
        if key in self.entries:
            entry.created = self.entries[key].created
        self.entries[key] = entry
        self.save()
        return entry

    def update(self, name: str, **fields: str) -> Entry:
        entry = self.get(name)
        for k, v in fields.items():
            if v is not None and k in ("username", "password", "url", "notes"):
                setattr(entry, k, v)
        entry.updated = time.time()
        self.save()
        return entry

    def delete(self, name: str) -> None:
        self.get(name)
        del self.entries[name.strip().lower()]
        self.save()

    def search(self, term: str) -> List[Entry]:
        t = term.strip().lower()
        hits = [e for e in self.entries.values()
                if t in e.name.lower() or t in e.username.lower() or t in e.url.lower()]
        return sorted(hits, key=lambda e: e.name.lower())

    def change_master(self, new_master: str) -> None:
        check_master(new_master)
        self._master = new_master
        self._salt = secrets.token_bytes(16)  # fresh salt for the new key
        self.save()


def check_master(master: str) -> None:
    if len(master) < MIN_MASTER_LENGTH:
        raise VaultError(f"Master password must be at least {MIN_MASTER_LENGTH} characters.")
