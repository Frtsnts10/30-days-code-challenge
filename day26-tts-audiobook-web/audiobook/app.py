"""Flask application: upload a TXT, get an MP3 audiobook."""
import os
import re
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_file

from .engines import ENGINES
from .jobs import JobManager
from .textutil import TextError, clean, decode_upload

LANGUAGES = {
    "en": "English", "id": "Indonesian", "es": "Spanish", "fr": "French",
    "de": "German", "it": "Italian", "pt": "Portuguese", "nl": "Dutch",
    "ja": "Japanese", "ko": "Korean", "zh-CN": "Chinese (Mandarin)",
    "hi": "Hindi", "ar": "Arabic", "ru": "Russian",
}
MAX_UPLOAD = 2 * 1024 * 1024


def create_app(engines=None, work_dir=None, sync_jobs=False):
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD + 4096
    engines = engines if engines is not None else ENGINES
    max_chars = int(os.environ.get("TTS_MAX_CHARS", "200000"))
    default_engine = os.environ.get("TTS_DEFAULT_ENGINE", "gtts")
    manager = JobManager(work_dir or Path(__file__).resolve().parent.parent / "workdir")

    def err(msg, code=400):
        return jsonify({"error": msg}), code

    @app.errorhandler(413)
    def too_big(_):
        return err("File too large (limit is 2 MB).", 413)

    @app.get("/")
    def index():
        return render_template("index.html", languages=LANGUAGES, max_chars=max_chars)

    @app.get("/api/engines")
    def list_engines():
        return jsonify({
            "default": default_engine if default_engine in engines else next(iter(engines)),
            "engines": [{"name": e.name, "label": e.label, "available": e.available()}
                        for e in engines.values()],
        })

    @app.post("/api/convert")
    def convert():
        upload = request.files.get("file")
        title = "Pasted text"
        try:
            if upload and upload.filename:
                if not upload.filename.lower().endswith((".txt", ".text", ".md")):
                    return err("Please upload a .txt file.")
                text = decode_upload(upload.read())
                title = Path(upload.filename).stem
            else:
                text = request.form.get("text", "")
        except TextError as exc:
            return err(str(exc))
        text = clean(text)
        if not re.search(r"\w", text):
            return err("There is no readable text to convert.")
        if len(text) > max_chars:
            return err(f"Text too long: {len(text):,} characters (limit {max_chars:,}).")
        lang = request.form.get("lang", "en")
        if lang not in LANGUAGES:
            return err("Unsupported language.")
        engine = engines.get(request.form.get("engine", default_engine))
        if engine is None:
            return err("Unknown engine.")
        if not engine.available():
            return err(f"The “{engine.name}” engine is not available on this server.", 503)
        slow = request.form.get("slow") in ("1", "true", "on")
        job = manager.start(text, title, engine, lang, slow, sync=sync_jobs)
        return jsonify(job.public()), 202

    @app.get("/api/jobs/<job_id>")
    def job_status(job_id):
        job = manager.get(job_id)
        return jsonify(job.public()) if job else err("Job not found or expired.", 404)

    @app.get("/api/jobs/<job_id>/audio")
    def job_audio(job_id):
        job = manager.get(job_id)
        if not job:
            return err("Job not found or expired.", 404)
        if job.status != "done" or not job.path or not job.path.exists():
            return err("Audio is not ready yet.", 409)
        ext = job.engine.extension
        name = re.sub(r"[^\w\- ]+", "", job.title).strip() or "audiobook"
        return send_file(
            job.path, mimetype="audio/mpeg" if ext == "mp3" else "audio/wav",
            as_attachment=request.args.get("download") == "1",
            download_name=f"{name}.{ext}", conditional=True,
        )

    return app
