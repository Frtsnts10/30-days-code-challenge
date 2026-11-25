# 📈 System Monitor & Alert

> **Day 2 / 30 — Daily Coding Project** · Bash · Lightweight Automation

A colourful live terminal dashboard for **CPU, memory, swap and disk usage** on Linux, with **thresholds and alerts** — terminal bell, an alert log file, desktop notifications, or any command you like (Telegram, ntfy, Slack webhook…).

One file, pure Bash. It reads `/proc` and `df` directly, so there is nothing to install.

## ✨ Features

| | |
|---|---|
| 📊 **Live dashboard** | Coloured usage bars (green → yellow → red), load average, uptime, every mounted disk and the busiest processes, refreshed in place |
| 🚨 **Thresholds** | Separate limits for CPU, memory, swap and disk (`0` turns one off) |
| ⏱️ **No false alarms** | `--sustain N` alerts only after N consecutive samples over the limit; `--cooldown` stops alert spam; a **recovered** event fires when the value drops back |
| 🔔 **Alert channels** | Terminal bell, `--log FILE`, `--notify` (desktop via `notify-send`), `--exec CMD` with ready-made environment variables |
| 🤖 **Script friendly** | `--quiet` for headless use, `--json` for one machine-readable sample, exit code `2` when an alert fired (great for cron) |
| 🛡️ **Robust** | Validates every option with friendly messages, handles missing swap, mounts with spaces, failing hooks, unwritable logs and Ctrl+C (cursor restored + session summary) |
| 🎨 **Looks good anywhere** | Unicode bars on UTF-8 terminals, ASCII fallback (`--ascii`), respects `NO_COLOR` / `--no-color` |

## 📋 Prerequisites

- **Linux** or **WSL** on Windows (macOS has no `/proc`, so it is not supported)
- **Bash 4.2+** (`bash --version`), plus `awk`, `df` and `ps`, which every distro ships
- Optional: `notify-send` for desktop notifications (`sudo apt install libnotify-bin`)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day02-system-monitor-alert
chmod +x sysmon.sh
./sysmon.sh
```

No dependencies to install. To use it from anywhere: `sudo cp sysmon.sh /usr/local/bin/sysmon`.

## 🚀 How to Run

```
./sysmon.sh [options]
```

| Option | Meaning | Default |
|---|---|---|
| `-i, --interval SEC` | Seconds between samples (decimals OK) | `2` |
| `-n, --count N` / `-1, --once` | Stop after N samples / take one sample | run until Ctrl+C |
| `-c, --cpu PCT` | CPU limit | `85` |
| `-m, --mem PCT` | Memory limit | `85` |
| `-w, --swap PCT` | Swap limit (`0` = off) | `0` |
| `-d, --disk PCT` | Disk limit, every mount | `90` |
| `-p, --path PATH` | Only watch the filesystem holding PATH (repeatable) | all disks |
| `-s, --sustain N` | Consecutive samples over the limit before alerting | `1` |
| `--cooldown SEC` | Wait before repeating an alert for the same metric | `300` |
| `-l, --log FILE` | Append alert/recovery events to FILE | — |
| `-x, --exec CMD` | Run CMD on every alert/recovery | — |
| `--notify` / `--no-bell` | Desktop notification / silence the bell | off / bell on |
| `-t, --top N` | Busiest processes to show (`0` hides) | `5` |
| `-q, --quiet` / `-j, --json` | Events only / one JSON sample | dashboard |
| `--color WHEN`, `--no-color`, `--ascii` | Output styling | auto |

Exit status: `0` no alert fired · `1` usage or system error · `2` at least one alert fired.

### 1. Live dashboard

```bash
./sysmon.sh -c 80 -m 80 -i 1
```

```
 ⚡ SYSMON  vm · Linux 6.18.44-fc-v880 · up 4m 43s
 sample 12 · every 1s · 09:19:18
──────────────────────────────────────────────────────────────────────────────
  CPU            ██░░░░░░░░░░░░░░░░░░░░░░    9.0%  ⚑  80%  2 cores · load 0.05 0.02 0.00
  Memory         ██░░░░░░░░░░░░░░░░░░░░░░    6.4%  ⚑  80%  511.5M / 7.8G
  Swap           no swap configured

 DISKS
  /              ███████░░░░░░░░░░░░░░░░░   28.6%  ⚑  90%  12.0G / 252.0G
  ...claude-code ██████████████████████░░   93.2%  ⚑  90%  381.7M / 417.8M
  .../env-runner ████████████████░░░░░░░░   67.0%  ⚑  90%  31.8M / 48.5M

 TOP PROCESSES
      PID    CPU%    MEM%  COMMAND
       81     1.4     4.1  claude
     2055     0.8     0.0  bash

 ALERTS
  09:19:18  ▲ Disk /opt/claude-code 93.2% ≥ 90%
  1 alert(s) fired this session

 Ctrl+C to quit
```

In your terminal the bars and percentages are coloured: green while safe, yellow within 10 points of the limit, red (bold) at or above it. Press **Ctrl+C** for a session summary with peak values.

### 2. Headless watcher with a log (server, tmux, systemd)

```bash
./sysmon.sh -q -m 70 -w 20 -s 2 -l ~/sysmon.log
```

```
sysmon · watching vm (cpu 85%, mem 70%, disk 90%, every 2s) · Ctrl+C to stop
09:19:26  ▲ Memory 75.0% ≥ 70%
09:19:26  ▲ Swap 25.0% ≥ 20%
09:21:40  ▼ Memory recovered: 64.2% < 70%
```

`~/sysmon.log`:

```
2026-11-25T09:19:26+0700 [ALERT] Memory at 75.0% (limit 70%) on vm
2026-11-25T09:19:26+0700 [ALERT] Swap at 25.0% (limit 20%) on vm
2026-11-25T09:21:40+0700 [RECOVERED] Memory back to 64.2% (limit 70%) on vm
```

### 3. Push alerts to your phone

`--exec` runs any shell command and passes the event as environment variables (`SYSMON_EVENT`, `SYSMON_METRIC`, `SYSMON_LABEL`, `SYSMON_VALUE`, `SYSMON_LIMIT`, `SYSMON_HOST`, `SYSMON_MESSAGE`). With the free [ntfy](https://ntfy.sh) app:

```bash
./sysmon.sh -q -s 3 -x 'curl -fsS -d "$SYSMON_MESSAGE" https://ntfy.sh/my-server-alerts'
```

Hooks time out after 15 s; a failing hook is reported on the dashboard instead of stopping the monitor.

### 4. One JSON sample for scripts and cron

```bash
./sysmon.sh --json -p / | jq '{cpu: .cpu.percent, mem: .memory.percent, disk: .disks[0].percent}'
```

```json
{ "cpu": 1.0, "mem": 6.2, "disk": 28.6 }
```

Cron job that emails you only when something is over the limit (`MAILTO` in crontab):

```
*/5 * * * * /usr/local/bin/sysmon -1 -q -d 85 >/dev/null || /usr/local/bin/sysmon -1 --no-color
```

### Friendly errors

```
$ ./sysmon.sh --cpu 150
sysmon: --cpu expects a whole number from 0 to 100 (got '150')
Run 'sysmon.sh --help' for usage.
```

## 🧪 Tests

```bash
bash tests/test_sysmon.sh
```

70 checks: CPU/memory maths against fixture `/proc` files, bar rendering, the alert engine (sustain, cooldown, recovery, hooks), every option validation, JSON output, quiet mode, colour handling and clean shutdown on SIGTERM.

## 🗂️ Folder Structure

```
day02-system-monitor-alert/
├── sysmon.sh              # the monitor (single file)
├── tests/
│   ├── test_sysmon.sh     # plain-bash test suite
│   └── fixtures/
│       ├── proc/          # fake /proc snapshot (MemAvailable, swap)
│       └── proc-legacy/   # older kernels without MemAvailable
├── .gitignore
└── README.md
```

## ⚙️ How It Works

- **CPU**: reads the aggregate `cpu` line of `/proc/stat` twice and computes `busy = (Δtotal − Δidle) / Δtotal` (iowait counts as idle).
- **Memory**: `MemTotal − MemAvailable` (falls back to `MemFree + Buffers + Cached` on old kernels); swap from `SwapTotal − SwapFree`.
- **Disks**: `df -Pk`, skipping pseudo filesystems (tmpfs, squashfs…) and duplicate bind mounts; usage is `used / (used + available)`, the same as `df`.
- **Alerts**: a per-metric state machine (streak → alert → cooldown → recovered).

## 📄 License

MIT — see [../LICENSE](../LICENSE).
