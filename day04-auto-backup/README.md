# 📦 Auto-Backup Directory

> **Day 4 / 30 — Daily Coding Project** · Bash · Lightweight Automation

Zip any folder into a timestamped archive, **verify it**, and **automatically delete backups older than 7 days** (configurable). One pure-Bash file, built for cron.

## ✨ Features

- 🗜️ Timestamped archives: `NAME_YYYYmmdd-HHMMSS.zip`, written to a `.part` file first so a crash never leaves a half-written backup
- ✅ Integrity check (`unzip -t`) before the archive is accepted
- ♻️ Rotation: removes backups older than `--keep-days` (default 7), always keeps the newest `--keep-min` (default 1), and **only touches files that match its own naming pattern**
- 🚫 Exclude patterns (`-x 'node_modules/*' -x '*.log'`), and a backup folder inside the source is excluded automatically
- 🔍 `--dry-run` and `--list`, `--log FILE`, `--quiet` for cron, coloured output (`NO_COLOR` respected)
- 🛡️ Friendly errors, clean Ctrl+C handling, exit codes `0` ok / `1` runtime error / `2` bad usage

## 📋 Prerequisites

- Linux, macOS or WSL with **Bash 4+** (macOS: `brew install bash`)
- `zip` and `unzip` — `sudo apt install zip unzip`

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day04-auto-backup
chmod +x autobackup.sh
```

No other dependencies to install.

## 🚀 Usage

```bash
./autobackup.sh SOURCE [-d DEST] [-n NAME] [-k DAYS] [-m N] [-x GLOB]... [--dry-run] [--list] [--log FILE] [-q]
```

Example:

```text
$ ./autobackup.sh ~/project -d ~/backups -x 'node_modules/*' -x '.git/*'
📦 Auto-Backup  Day 4 / 30
   Source : /home/me/project
   Target : /home/me/backups/project_20261202-174107.zip
   Keep   : 7 day(s), at least 1 backup(s)
✔ Created project_20261202-174107.zip - 1.4 MB, 212 file(s), 0s, integrity verified
🗑  deleted project_20261124-020001.zip (1.3 MB, 8 days old)
✔ Rotation: removed 1 old backup(s), freed 1.3 MB.
8 backup(s) now stored in /home/me/backups
```

```text
$ ./autobackup.sh ~/project -d ~/backups --list
BACKUP                                       SIZE      AGE
project_20261202-174107.zip                1.4 MB       0d
```

Run nightly at 02:00 via cron (`crontab -e`):

```cron
0 2 * * * /path/to/autobackup.sh -q ~/Documents -d ~/backups --log ~/backups/backup.log
```

Windows users: run it inside WSL.

## 🧪 Tests

```bash
bash tests/test_autobackup.sh   # 32 checks: backup, excludes, rotation, dry-run, errors
```

## 📁 Structure

```
day04-auto-backup/
├── autobackup.sh
├── tests/test_autobackup.sh
├── .gitignore
└── README.md
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
