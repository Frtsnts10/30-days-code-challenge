import http.server
import shutil
import socketserver
import subprocess
import threading
from pathlib import Path

import pytest

from mediadl import errors, utils
from mediadl.cli import main
from mediadl.core import Downloader, Settings, ffmpeg_available


# ---------- errors ----------
@pytest.mark.parametrize("msg,kind", [
    ("ERROR: [youtube] abc: Private video. Sign in if you've been granted access", "private"),
    ("Sign in to confirm your age", "age"),
    ("This video is available to this channel's members on level: X", "members"),
    ("The uploader has not made this video available in your country", "geo"),
    ("Video unavailable", "removed"),
    ("Unsupported URL: https://x.com", "unsupported"),
    ("HTTP Error 404: Not Found", "notfound"),
    ("HTTP Error 429: Too Many Requests", "rate"),
    ("The read operation timed out", "network"),
    ("[Errno 28] No space left on device", "disk"),
    ("something weird", "unknown"),
])
def test_classify(msg, kind):
    assert errors.classify(msg).kind == kind


def test_retryable_flags():
    assert errors.classify("timed out").retryable
    assert not errors.classify("Private video").retryable


# ---------- utils ----------
def test_normalize_url():
    assert utils.normalize_url("example.com/v") == "https://example.com/v"
    assert utils.normalize_url(" <https://a.com/x> ") == "https://a.com/x"
    assert utils.normalize_url("http://localhost:8000/a") == "http://localhost:8000/a"
    for bad in ["", "ftp://a.com", "not a url", "nodots", "javascript:alert(1)"]:
        assert utils.normalize_url(bad) is None


def test_collect_urls_batch(tmp_path):
    f = tmp_path / "b.txt"
    f.write_text("# comment\nhttps://a.com/1\n\nhttps://a.com/2 # inline\nbad url\nhttps://a.com/1\n", "utf-8")
    valid, invalid = utils.collect_urls(["a.com/3"], f)
    assert valid == ["https://a.com/3", "https://a.com/1", "https://a.com/2"]
    assert invalid == ["bad url"]


def test_batch_missing(tmp_path):
    with pytest.raises(ValueError):
        utils.read_batch_file(tmp_path / "none.txt")


def test_formatters():
    assert utils.human_size(None) == "?"
    assert utils.human_size(1536) == "1.5 KiB"
    assert utils.human_duration(3725) == "1:02:05"
    assert utils.human_duration(65) == "01:05"


def test_format_selector():
    assert utils.video_format_selector(None) == "bv*+ba/b"
    assert "height<=720" in utils.video_format_selector(720)


def _opts(**kw):
    base = dict(output_dir=Path("d"), template="%(title)s.%(ext)s", audio=None, quality=None, cookies=None,
                browser=None, archive=None, proxy=None, retries=3, sleep=0, playlist=False,
                subtitles=False, hooks=[], ffmpeg_ok=True)
    base.update(kw)
    return utils.build_ydl_options(**base)


def test_options_audio_and_cookies():
    o = _opts(audio="mp3", browser="firefox", archive=Path("a.txt"), proxy="http://p:1")
    assert o["format"] == "bestaudio/best"
    assert o["postprocessors"][0]["preferredcodec"] == "mp3"
    assert o["cookiesfrombrowser"] == ("firefox",)
    assert o["download_archive"] == "a.txt" and o["proxy"] == "http://p:1"
    assert o["noplaylist"] is True


def test_options_without_ffmpeg():
    o = _opts(ffmpeg_ok=False, quality=480)
    assert "+" not in o["format"] and "merge_output_format" not in o


# ---------- CLI validation ----------
def test_cli_no_urls(capsys):
    assert main([]) == 2


def test_cli_bad_quality():
    with pytest.raises(SystemExit):
        main(["a.com", "-q", "5"])


def test_cli_audio_quality_conflict():
    with pytest.raises(SystemExit):
        main(["a.com", "-a", "-q", "720"])


def test_cli_missing_cookie_file(tmp_path):
    with pytest.raises(SystemExit):
        main(["a.com", "--cookies", str(tmp_path / "nope.txt")])


# ---------- real end-to-end against a local HTTP server ----------
@pytest.fixture(scope="module")
def server(tmp_path_factory):
    if not ffmpeg_available():
        pytest.skip("ffmpeg needed to build the sample video")
    root = tmp_path_factory.mktemp("srv")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x120:rate=10",
                    "-f", "lavfi", "-i", "sine=duration=1", "-shortest", "-c:v", "libx264", "-c:a", "aac",
                    str(root / "clip.mp4")], check=True)

    class H(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=str(root), **k)

        def log_message(self, *a):
            pass

    srv = socketserver.TCPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def _settings(tmp_path, **kw):
    return Settings(output_dir=tmp_path, template=utils.DEFAULT_TEMPLATE, attempts=1, **kw)


def test_download_and_archive(server, tmp_path):
    arch = tmp_path / "arch.txt"
    dl = Downloader(_settings(tmp_path, archive=arch))
    res = dl.download(f"{server}/clip.mp4")
    assert res.ok and not res.skipped
    files = list(tmp_path.rglob("*.mp4"))
    assert len(files) == 1 and "[clip]" in files[0].name and files[0].parent.name == "Unknown"
    again = dl.download(f"{server}/clip.mp4")
    assert again.ok and again.skipped


def test_download_audio(server, tmp_path):
    res = Downloader(_settings(tmp_path, audio="mp3")).download(f"{server}/clip.mp4")
    assert res.ok and list(tmp_path.rglob("*.mp3"))


def test_download_404_is_friendly(server, tmp_path):
    res = Downloader(_settings(tmp_path)).download(f"{server}/missing.mp4")
    assert not res.ok and res.failure.kind == "notfound"


def test_download_unwritable_dir(server, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("x")
    res = Downloader(Settings(output_dir=blocker / "sub", template="%(title)s.%(ext)s")).download(f"{server}/clip.mp4")
    assert not res.ok


def test_cli_end_to_end(server, tmp_path, capsys):
    code = main([f"{server}/clip.mp4", f"{server}/missing.mp4", "-o", str(tmp_path), "--no-color"])
    assert code == 1
    assert list(tmp_path.rglob("*.mp4"))
