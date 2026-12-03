# 🔐 PwVault — Password Generator & Encrypted Vault

> **Day 6 / 30 — Daily Coding Project** · Python · Lightweight Automation

An interactive CLI that generates strong random passwords and stores them in a **locally encrypted vault**. Built with [Rich](https://github.com/Textualize/rich) (pretty output) and [questionary](https://github.com/tmbo/questionary) (interactive menu). Also fully scriptable through sub-commands.

## ✨ Features

- 🎲 **Secure generator** — uses Python's `secrets` module; length 4–256, per-class toggles, guaranteed one char per enabled class, optional "avoid look-alikes" (`Il1O0`), numeric PINs, entropy-based strength meter.
- 🔒 **Real encryption** — master password → **scrypt** (N=2¹⁵) → **Fernet** (AES-128-CBC + HMAC-SHA256). Wrong password and tampering are both detected. Nothing is stored in plain text, not even entry names.
- 🛡️ **Safe storage** — atomic writes (no half-written vault), file mode `0600`, fresh salt on master-password change.
- 🧭 **Interactive menu** *and* sub-commands: `generate`, `init`, `add`, `list`, `get`, `edit`, `delete`, `passwd`.
- 📋 Optional clipboard copy (`pbcopy` / `clip` / `wl-copy` / `xclip` / `xsel` if installed).
- 🙋 Friendly errors for missing/corrupt vaults, wrong password, duplicate entries, bad options.

## 📋 Prerequisites

- Python 3.9+
- `pip install -r requirements.txt` (cryptography, rich, questionary)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day06-password-vault
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## 🚀 Usage

```bash
python -m pwvault                 # interactive menu (creates the vault on first run)
python -m pwvault generate -l 16 --avoid-ambiguous
python -m pwvault init
python -m pwvault add github -u filbert -g --url https://github.com
python -m pwvault list [search]
python -m pwvault get github [--show] [--copy] [--plain]
python -m pwvault edit github -g
python -m pwvault delete github -y
python -m pwvault passwd
```

Vault location: `~/.pwvault/vault.enc` (override with `-f FILE` or `PWVAULT_FILE`; see `.env.example`). For scripts/CI you can supply the master password via `PWVAULT_MASTER` — otherwise you are always prompted (recommended, never echoed).

### Example output

```text
$ python -m pwvault generate -l 16 --avoid-ambiguous
╭─ Generated password ─╮
│ QJ_5/?ND^,a%Hj[D     │
╰──────────────────────╯
Strength: Very strong (103 bits)

$ python -m pwvault list
╭────────┬──────────┬────────────────────┬────────────╮
│ Name   │ Username │ URL                │ Updated    │
├────────┼──────────┼────────────────────┼────────────┤
│ github │ filbert  │ https://github.com │ 2026-12-03 │
╰────────┴──────────┴────────────────────┴────────────╯

$ python -m pwvault get github
╭─────────── 🔑 github ────────────╮
│ Username: filbert                │
│ Password: ••••••••••••           │
│ URL:      https://github.com     │
│ Strength: Very strong (129 bits) │
╰──────────────────────────────────╯
```

Exit codes: `0` ok · `1` error · `2` wrong master password · `3` entry not found/exists.

## 🧪 Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q      # 15 tests: generator, crypto, tamper detection, CRUD, CLI flow
```

## 🗂️ Structure

```
day06-password-vault/
├── pwvault/
│   ├── __init__.py
│   ├── __main__.py
│   ├── cli.py         # sub-commands + interactive menu
│   ├── generator.py   # secure password/PIN generation + strength
│   └── vault.py       # scrypt + Fernet encrypted storage
├── tests/test_pwvault.py
├── requirements.txt / requirements-dev.txt
├── .env.example
└── README.md
```

> ⚠️ If you forget the master password the vault **cannot be recovered**. Back up `vault.enc` regularly.

## 📄 License

MIT — see [../LICENSE](../LICENSE).
