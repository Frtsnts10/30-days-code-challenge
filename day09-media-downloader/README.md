# 🎬 Media Downloader

> **Day 9 / 30 — Daily Coding Project** · Python · API, Data & Web Utilities

A friendly command-line wrapper around [yt-dlp](https://github.com/yt-dlp/yt-dlp) that downloads video or audio from 1000+ sites with **automatic file naming**, a live progress bar and — most importantly — **clear handling of private, age-restricted, geo-blocked and removed videos**. In a batch, one bad link never stops the rest.

## ✨ Features

- 📁 **Auto naming** — files land in `downloads/<Uploader>/<Title> [id].<ext>` (illegal characters stripped, length capped). Playlists use `<Playlist>/<001> - <Title>`. Fully customisable with `--template`.
- 🔒 **Private / restricted video handling** — errors are classified (private, age-restricted, members-only, geo-blocked, removed, live-not-started, 404/403, rate-limited, network, disk) and shown with a plain-English explanation and a hint, e.g. use `--cookies-from-browser firefox`. The batch carries on.
- 🔁 **Retries** — transient network errors / HTTP 429 are retried with backoff; interrupted downloads resume from `.part` files.
- 🎧 **Audio mode** — `-a` / `-a flac` extracts audio (mp3, m4a, opus, flac, wav, aac, vorbis).
- 📺 **Quality cap** — `-q 720` picks the best stream up to 720p.
- 📜 **Batch + playlists** — pass many URLs or `-b urls.txt` (supports `#` comments); `-p` downloads whole playlists.
- 🗂️ **Archive** — `--archive` remembers downloaded IDs so re-runs skip them.
- 🔍 `--info` shows title / uploader / duration without downloading.
- 🧪 Exit codes: `0` all OK · `1` some failed · `2` usage error · `130` interrupted.

## 📋 Prerequisites

- Python 3.9+
- [FFmpeg](https://ffmpeg.org/) (needed for audio extraction, merging HD video + audio and subtitles; without it only single-file formats are used)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day09-media-downloader
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## 🚀 Usage

```bash
python -m mediadl https://www.youtube.com/watch?v=VIDEO_ID
python -m mediadl URL1 URL2 -q 720 -o ~/Videos
python -m mediadl -b urls.txt --archive --sleep 2
python -m mediadl URL -a            # mp3
python -m mediadl PLAYLIST_URL -p -a m4a
python -m mediadl PRIVATE_URL --cookies-from-browser firefox
python -m mediadl URL --info
```

Real example (local test server, one valid and one broken link):

```text
$ python -m mediadl http://localhost:8765/sample.mp4 http://localhost:8765/nope.mp4 -o out
mediadl · 2 URL(s) → out
[1/2] http://localhost:8765/sample.mp4
  ✓ done
[2/2] http://localhost:8765/nope.mp4
  ✗ Page not found (HTTP 404/410) - the link is wrong or the video was deleted.
 # Status  Title / URL                     Details
 1 OK      sample                          sample [sample].mp4 (0.5s)
 2 FAILED  http://localhost:8765/nope.mp4  Page not found (HTTP 404/410) ...
1 downloaded · 0 skipped · 1 failed
```

| Option | Meaning |
|---|---|
| `-o, --output DIR` | output folder (default `downloads`) |
| `-a [FORMAT]` | audio only (default mp3) |
| `-q HEIGHT` | max video height (100–4320) |
| `-t, --template` | yt-dlp output template |
| `-p, --playlist` | download full playlists |
| `--subs` | download & embed subtitles (en, id) |
| `--cookies FILE` / `--cookies-from-browser NAME` | access private / age-gated videos |
| `--archive [FILE]` | skip already downloaded videos |
| `--proxy URL`, `--retries N`, `--sleep S` | network tuning |
| `--info`, `--no-color`, `-V` | misc |

> Only download content you own or have permission to download, and respect each site's terms of service.

## 🧪 Tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

The tests include real end-to-end downloads against a local HTTP server (needs FFmpeg to build a sample clip; skipped otherwise). Real YouTube access is not part of the tests, so site-specific messages are covered by unit tests of the error classifier.

## 🗂️ Structure

```
day09-media-downloader/
├── mediadl/
│   ├── __init__.py
│   ├── __main__.py   # python -m mediadl
│   ├── cli.py        # argparse + Rich UI
│   ├── core.py       # yt-dlp engine, retries
│   ├── errors.py     # error classifier
│   └── utils.py      # URLs, batch files, yt-dlp options
├── tests/test_mediadl.py
├── requirements.txt / requirements-dev.txt
└── README.md
```

## 📄 License

See [../LICENSE](../LICENSE) (MIT).
