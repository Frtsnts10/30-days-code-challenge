import json
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pwvault import cli
from pwvault.generator import (GeneratorError, AMBIGUOUS, DIGITS, LOWER, SYMBOLS, UPPER,
                               entropy_bits, generate_password, generate_pin, strength)
from pwvault.vault import (CorruptVaultError, EntryExists, EntryNotFound, Vault, VaultError,
                           WrongPasswordError)

MASTER = "correct horse battery"


@pytest.fixture(autouse=True)
def fast_kdf(monkeypatch):
    monkeypatch.setattr("pwvault.vault.SCRYPT_N", 2 ** 10)


@pytest.fixture
def path(tmp_path):
    return tmp_path / "v.enc"


def test_generate_length_and_classes():
    for _ in range(50):
        pw = generate_password(12)
        assert len(pw) == 12
        assert any(c in LOWER for c in pw) and any(c in UPPER for c in pw)
        assert any(c in DIGITS for c in pw) and any(c in SYMBOLS for c in pw)


def test_generate_options():
    pw = generate_password(64, symbols=False, upper=False, avoid_ambiguous=True)
    assert not any(c in SYMBOLS or c in UPPER or c in AMBIGUOUS for c in pw)
    assert generate_password(8) != generate_password(8)


@pytest.mark.parametrize("kwargs", [{"length": 2}, {"length": 1000}, {"length": 8, "lower": False,
                                    "upper": False, "digits": False, "symbols": False}])
def test_generate_errors(kwargs):
    with pytest.raises(GeneratorError):
        generate_password(**kwargs)


def test_pin():
    assert len(generate_pin(8)) == 8 and generate_pin(8).isdigit()
    with pytest.raises(GeneratorError):
        generate_pin(1)


def test_strength_ordering():
    assert strength("abc")[0] == "Very weak"
    assert strength("aaaaaaaaaaaaaaaa")[1] < strength(generate_password(16))[1]
    assert strength(generate_password(32))[0] == "Very strong"
    assert entropy_bits("") == 0


def test_vault_roundtrip_and_encrypted_on_disk(path):
    v = Vault.create(path, MASTER)
    v.add("GitHub", "me", "s3cr3t-PASSWORD", "https://github.com", "note")
    raw = path.read_text()
    assert "s3cr3t-PASSWORD" not in raw and "GitHub" not in raw
    assert json.loads(raw)["kdf"]["name"] == "scrypt"
    v2 = Vault.open(path, MASTER)
    assert v2.get("github").password == "s3cr3t-PASSWORD"
    assert v2.names() == ["GitHub"]


def test_wrong_password_and_tamper(path):
    Vault.create(path, MASTER).add("a", "u", "p")
    with pytest.raises(WrongPasswordError):
        Vault.open(path, "wrong password!")
    doc = json.loads(path.read_text())
    doc["data"] = doc["data"][:-4] + "AAAA"
    path.write_text(json.dumps(doc))
    with pytest.raises(WrongPasswordError):
        Vault.open(path, MASTER)


def test_corrupt_and_missing(path):
    with pytest.raises(VaultError):
        Vault.open(path, MASTER)
    path.write_text("not json")
    with pytest.raises(CorruptVaultError):
        Vault.open(path, MASTER)


def test_crud(path):
    v = Vault.create(path, MASTER)
    v.add("Mail", "me@x.com", "pw1")
    with pytest.raises(EntryExists):
        v.add("mail", "x", "pw2")
    v.add("mail", "x", "pw2", overwrite=True)
    assert v.get("MAIL").password == "pw2"
    v.update("mail", url="https://m.x")
    assert Vault.open(path, MASTER).get("mail").url == "https://m.x"
    assert [e.name for e in v.search("m.x")] == ["mail"]
    v.delete("mail")
    with pytest.raises(EntryNotFound):
        v.get("mail")
    with pytest.raises(VaultError):
        v.add("", "u", "p")
    with pytest.raises(VaultError):
        v.add("n", "u", "")


def test_master_rules_and_change(path):
    with pytest.raises(VaultError):
        Vault.create(path, "short")
    v = Vault.create(path, MASTER)
    v.add("a", "u", "p")
    with pytest.raises(VaultError):
        Vault.create(path, MASTER)  # already exists
    v.change_master("a brand new master")
    with pytest.raises(WrongPasswordError):
        Vault.open(path, MASTER)
    assert Vault.open(path, "a brand new master").get("a").password == "p"


@pytest.mark.skipif(os.name == "nt", reason="POSIX permissions")
def test_file_permissions(path):
    Vault.create(path, MASTER)
    assert oct(path.stat().st_mode & 0o777) == "0o600"


def test_cli_flow(path, monkeypatch, capsys):
    monkeypatch.setenv("PWVAULT_MASTER", MASTER)
    base = ["-f", str(path)]
    assert cli.main(base + ["init"]) == 0
    assert cli.main(base + ["add", "site", "-u", "bob", "-g", "--url", "https://s.io"]) == 0
    assert cli.main(base + ["add", "site", "-p", "x"]) == 3  # exists
    assert cli.main(base + ["list"]) == 0
    capsys.readouterr()
    assert cli.main(base + ["get", "site", "--plain"]) == 0
    pw = capsys.readouterr().out.strip()
    assert len(pw) == 20
    assert cli.main(base + ["get", "nope"]) == 3
    assert cli.main(base + ["edit", "site", "-p", "newpass123"]) == 0
    assert cli.main(base + ["delete", "site", "-y"]) == 0
    monkeypatch.setenv("PWVAULT_MASTER", "wrongwrong")
    assert cli.main(base + ["list"]) == 2


def test_cli_generate_and_errors(capsys):
    assert cli.main(["generate", "--plain", "-l", "30", "--no-symbols"]) == 0
    assert len(capsys.readouterr().out.strip()) == 30
    assert cli.main(["generate", "-l", "1"]) == 1
    assert cli.main(["generate", "--pin", "--plain"]) == 0
    assert len(capsys.readouterr().out.strip()) == 6
