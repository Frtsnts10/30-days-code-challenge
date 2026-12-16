# 📖 Audiobook Studio — Day 26 / 30

A small Flask web app that turns a `.txt` file (or pasted text) into an MP3 audiobook. Pick a language and a voice engine, watch a live progress bar, then listen in the browser or download the MP3.

- **Two engines:** Google TTS via `gTTS` (online, natural voice) and `pyttsx3` (offline system voice; MP3 if `ffmpeg` is installed, otherwise WAV).
- **Robust input:** UTF-8 / UTF-16 / Windows-1252 files, binary-file detection, 2 MB upload limit, character limit, friendly JSON errors.
- **Long texts:** split on sentence boundaries into chunks, converted in a background thread with polled progress.
- **UI:** responsive, drag-and-drop, automatic dark mode, no external CDN.

## Prerequisites

- Python 3.10+
- Internet access for the `gtts` engine
- Offline engine only: eSpeak (`sudo apt install espeak-ng`), and optionally `ffmpeg` for MP3 output

## Install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day26-tts-audiobook-web
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

## Run

```bash
python run.py
# 📖 Audiobook Studio running at http://127.0.0.1:5000
```

Open the URL, drop a `.txt` file, choose a language, press **Convert to audio**. Settings (see `.env.example`): `HOST`, `PORT`, `TTS_DEFAULT_ENGINE`, `TTS_MAX_CHARS`.

API example:

```bash
curl -F "file=@story.txt" -F lang=en -F engine=gtts http://127.0.0.1:5000/api/convert
# {"id":"4c98…","status":"running","progress":0,"chunks":12,...}
curl http://127.0.0.1:5000/api/jobs/4c98…            # poll status
curl -o story.mp3 "http://127.0.0.1:5000/api/jobs/4c98…/audio?download=1"
```

Bad input returns `{"error": "..."}` with a 4xx code, for example `There is no readable text to convert.`

## Tests

```bash
python -m pytest -q tests     # 16 tests, use a fake engine (no network needed)
```

## Structure

```
day26-tts-audiobook-web/
├── audiobook/
│   ├── app.py          # Flask routes
│   ├── engines.py      # gTTS and pyttsx3 engines
│   ├── jobs.py         # background jobs, progress, cleanup (1 h TTL)
│   ├── textutil.py     # decoding, cleaning, chunking
│   ├── static/         # style.css, app.js
│   └── templates/index.html
├── tests/test_app.py
├── run.py
├── requirements.txt
└── .env.example
```

Jobs live in memory in a single process, so run one server process. Files in `workdir/` are deleted after an hour.

## License

MIT, see [../LICENSE](../LICENSE).
