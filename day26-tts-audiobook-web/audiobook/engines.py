"""Pluggable text-to-speech engines.

An engine exposes: name, label, extension, available() and
synthesize(chunks, lang, out_path, slow, on_progress).
"""
import shutil
import subprocess
import tempfile
from pathlib import Path


class EngineError(RuntimeError):
    """Raised with a user-friendly message when synthesis fails."""


class GTTSEngine:
    name = "gtts"
    label = "Google TTS (online, natural voice)"
    extension = "mp3"

    def available(self) -> bool:
        try:
            import gtts  # noqa: F401
            return True
        except ImportError:
            return False

    def synthesize(self, chunks, lang, out_path, slow=False, on_progress=None):
        from gtts import gTTS
        from gtts.tts import gTTSError

        try:
            with open(out_path, "wb") as fh:
                for i, chunk in enumerate(chunks, 1):
                    # MP3 frames can be concatenated byte-for-byte
                    gTTS(text=chunk, lang=lang, slow=slow).write_to_fp(fh)
                    if on_progress:
                        on_progress(i, len(chunks))
        except ValueError as exc:  # unsupported language
            raise EngineError(f"Language not supported by gTTS: {lang}") from exc
        except gTTSError as exc:
            raise EngineError(
                "Could not reach the Google TTS service. Check your internet "
                "connection or switch to the offline engine."
            ) from exc
        except OSError as exc:
            raise EngineError(f"Network or file error: {exc}") from exc


class Pyttsx3Engine:
    name = "pyttsx3"
    label = "System voice (offline, robotic)"

    @property
    def extension(self):
        return "mp3" if shutil.which("ffmpeg") else "wav"

    def available(self) -> bool:
        try:
            import pyttsx3

            pyttsx3.init().stop()
            return True
        except Exception:
            return False

    def synthesize(self, chunks, lang, out_path, slow=False, on_progress=None):
        import pyttsx3

        try:
            engine = pyttsx3.init()
        except Exception as exc:
            raise EngineError(
                "No offline voice found. Install eSpeak (Linux), or use the online engine."
            ) from exc
        if slow:
            engine.setProperty("rate", int(engine.getProperty("rate") * 0.75))
        out_path = Path(out_path)
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "all.wav"
            try:
                engine.save_to_file("\n".join(chunks), str(wav))
                engine.runAndWait()
            except Exception as exc:
                raise EngineError(f"Offline engine failed: {exc}") from exc
            if not wav.exists() or wav.stat().st_size == 0:
                raise EngineError("Offline engine produced no audio.")
            if self.extension == "mp3":
                res = subprocess.run(
                    ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), str(out_path)],
                    capture_output=True, text=True,
                )
                if res.returncode != 0:
                    raise EngineError(f"ffmpeg conversion failed: {res.stderr.strip()[:200]}")
            else:
                shutil.copyfile(wav, out_path)
        if on_progress:
            on_progress(len(chunks), len(chunks))


ENGINES = {e.name: e for e in (GTTSEngine(), Pyttsx3Engine())}
