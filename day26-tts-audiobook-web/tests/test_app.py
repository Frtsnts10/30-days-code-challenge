import io
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from audiobook.app import create_app  # noqa: E402
from audiobook.engines import EngineError  # noqa: E402
from audiobook.textutil import TextError, chunk_text, clean, decode_upload  # noqa: E402


class FakeEngine:
    name, label, extension = "fake", "Fake", "mp3"

    def __init__(self, fail=None, ok=True):
        self.fail, self.ok, self.calls = fail, ok, []

    def available(self):
        return self.ok

    def synthesize(self, chunks, lang, out_path, slow=False, on_progress=None):
        if self.fail:
            raise EngineError(self.fail)
        self.calls.append((list(chunks), lang, slow))
        Path(out_path).write_bytes(b"ID3fake" * 10)
        if on_progress:
            on_progress(len(chunks), len(chunks))


def make(tmp_path, engine=None):
    eng = engine or FakeEngine()
    app = create_app({"fake": eng}, tmp_path, sync_jobs=True)
    return app.test_client(), eng


def test_chunking_respects_limit_and_keeps_words():
    text = "Hello world. " * 400 + "x" * 5000
    chunks = chunk_text(text, 1500)
    assert all(len(c) <= 1500 for c in chunks)
    assert "".join(chunks).count("x") == 5000


def test_chunk_skips_symbol_only():
    assert chunk_text("...\n---\n") == []


def test_decode_variants_and_binary():
    assert decode_upload("héllo".encode("utf-8-sig")) == "héllo"
    assert decode_upload("café".encode("cp1252")) == "café"
    with pytest.raises(TextError):
        decode_upload(b"\x00\x01\x02")


def test_clean():
    assert clean("a \r\n\r\n\r\n\r\nb\t\tc ") == "a\n\nb c"


def test_index_and_engines(tmp_path):
    c, _ = make(tmp_path)
    assert b"Audiobook Studio" in c.get("/").data
    j = c.get("/api/engines").get_json()
    assert j["engines"][0]["name"] == "fake" and j["default"] == "fake"


def test_convert_text_and_download(tmp_path):
    c, eng = make(tmp_path)
    r = c.post("/api/convert", data={"text": "Hello there. How are you?", "lang": "en", "engine": "fake"})
    assert r.status_code == 202
    jid = r.get_json()["id"]
    st = c.get(f"/api/jobs/{jid}").get_json()
    assert st["status"] == "done" and st["progress"] == 100
    audio = c.get(f"/api/jobs/{jid}/audio?download=1")
    assert audio.status_code == 200 and audio.mimetype == "audio/mpeg"
    assert "attachment" in audio.headers["Content-Disposition"]
    assert eng.calls[0][1] == "en"


def test_convert_file_upload_uses_filename(tmp_path):
    c, _ = make(tmp_path)
    data = {"file": (io.BytesIO(b"Chapter one. It begins."), "My Book.txt"), "lang": "id", "engine": "fake"}
    r = c.post("/api/convert", data=data, content_type="multipart/form-data")
    jid = r.get_json()["id"]
    cd = c.get(f"/api/jobs/{jid}/audio?download=1").headers["Content-Disposition"]
    assert "My Book.mp3" in cd


@pytest.mark.parametrize("data,code", [
    ({"text": "   "}, 400),
    ({"text": "!!!"}, 400),
    ({"text": "hi", "lang": "xx"}, 400),
    ({"text": "hi", "engine": "nope"}, 400),
])
def test_bad_input(tmp_path, data, code):
    c, _ = make(tmp_path)
    r = c.post("/api/convert", data=data)
    assert r.status_code == code and "error" in r.get_json()


def test_wrong_extension_and_binary(tmp_path):
    c, _ = make(tmp_path)
    r = c.post("/api/convert", data={"file": (io.BytesIO(b"x"), "a.pdf")}, content_type="multipart/form-data")
    assert r.status_code == 400
    r = c.post("/api/convert", data={"file": (io.BytesIO(b"\x00\x00bin"), "a.txt")}, content_type="multipart/form-data")
    assert r.status_code == 400


def test_too_large_upload(tmp_path):
    c, _ = make(tmp_path)
    big = io.BytesIO(b"a " * (1100 * 1024))
    r = c.post("/api/convert", data={"file": (big, "big.txt")}, content_type="multipart/form-data")
    assert r.status_code == 413


def test_engine_failure_reported(tmp_path):
    c, _ = make(tmp_path, FakeEngine(fail="Network down"))
    jid = c.post("/api/convert", data={"text": "Hello", "engine": "fake"}).get_json()["id"]
    st = c.get(f"/api/jobs/{jid}").get_json()
    assert st["status"] == "error" and st["error"] == "Network down"
    assert c.get(f"/api/jobs/{jid}/audio").status_code == 409


def test_unavailable_engine_and_missing_job(tmp_path):
    c, _ = make(tmp_path, FakeEngine(ok=False))
    assert c.post("/api/convert", data={"text": "Hello", "engine": "fake"}).status_code == 503
    assert c.get("/api/jobs/doesnotexist").status_code == 404
    assert c.get("/api/jobs/doesnotexist/audio").status_code == 404


def test_too_many_characters(tmp_path):
    c, _ = make(tmp_path)
    r = c.post("/api/convert", data={"text": "word " * 50000, "engine": "fake"})
    assert r.status_code == 400 and "too long" in r.get_json()["error"]
