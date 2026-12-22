import json
import os

import pytest

from clipboard_history import cli
from clipboard_history.core import History, MemoryBackend, Monitor, looks_sensitive


def texts(h):
    return [e.text for e in h.entries()]


def test_add_and_order_newest_first():
    h = History()
    h.add("a"); h.add("b")
    assert texts(h) == ["b", "a"]


def test_rejects_empty_whitespace_too_long():
    h = History(max_len=5)
    assert not h.add("") and not h.add("   \n") and not h.add("toolong")
    assert texts(h) == []


def test_dedupe_moves_to_top_and_keeps_pin():
    h = History()
    h.add("a"); h.add("b")
    h.toggle_pin(1)  # "a" is pinned -> shown first
    h.add("a")
    assert texts(h) == ["a", "b"] and h.entries()[0].pinned
    assert len(h.entries()) == 2


def test_cap_evicts_oldest_unpinned_only():
    h = History(max_size=2)
    h.add("keep"); h.toggle_pin(0)
    for t in "xyz":
        h.add(t)
    assert texts(h) == ["keep", "z", "y"]


def test_pin_toggle_and_bad_index():
    h = History()
    h.add("a")
    assert h.toggle_pin(0) is True and h.toggle_pin(0) is False
    with pytest.raises(IndexError):
        h.get(5)
    with pytest.raises(IndexError):
        h.get(-1)


def test_search_case_insensitive():
    h = History()
    for t in ("Hello World", "foo", "HELLO"):
        h.add(t)
    assert [e.text for e in h.search("hello")] == ["HELLO", "Hello World"]
    assert h.search("zzz") == []


def test_clear_keeps_pinned_by_default():
    h = History()
    h.add("a"); h.add("b"); h.toggle_pin(0)
    assert h.clear() == 1 and texts(h) == ["b"]
    assert h.clear(keep_pinned=False) == 1 and texts(h) == []


def test_sensitive_guard():
    assert looks_sensitive("Tr0ub4dor&3x")
    assert not looks_sensitive("https://example.com/Path?x=1")
    assert not looks_sensitive("hello world 123")
    assert not looks_sensitive("password")
    h = History()
    assert not h.add("Tr0ub4dor&3x")
    assert History(skip_sensitive=False).add("Tr0ub4dor&3x")


def test_persistence_roundtrip_atomic(tmp_path):
    p = tmp_path / "sub" / "h.json"
    h = History(path=p)
    h.add("héllo ✓"); h.add("b"); h.toggle_pin(1)
    assert [f.name for f in p.parent.iterdir()] == ["h.json"]  # no temp leftovers
    if os.name == "posix":
        assert oct(p.stat().st_mode & 0o777) == "0o600"
    h2 = History(path=p)
    assert texts(h2) == texts(h) and h2.entries()[0].pinned


def test_corrupt_file_is_preserved_not_crashing(tmp_path):
    p = tmp_path / "h.json"
    p.write_text("{not json")
    h = History(path=p)
    assert texts(h) == []
    assert (tmp_path / "h.json.corrupt").read_text() == "{not json"
    h.add("ok")
    assert json.loads(p.read_text())[0]["text"] == "ok"


def test_wrong_shape_json(tmp_path):
    p = tmp_path / "h.json"
    p.write_text('"a string"')
    assert texts(History(path=p)) == []


def test_invalid_limits():
    with pytest.raises(ValueError):
        History(max_size=0)


def test_monitor_records_changes_pause_and_resume():
    b, h = MemoryBackend(), History()
    m = Monitor(b, h)
    assert not m.poll_once()          # empty clipboard
    b.set("one"); assert m.poll_once()
    assert not m.poll_once()          # unchanged
    m.paused = True
    b.set("secret-while-paused"); assert not m.poll_once()
    m.paused = False
    assert not m.poll_once()          # paused copy is never recorded
    b.set("two"); assert m.poll_once()
    assert texts(h) == ["two", "one"]


def test_monitor_copy_bumps_entry_without_duplicate():
    b, h = MemoryBackend(), History()
    m = Monitor(b, h)
    for t in ("a", "b"):
        b.set(t); m.poll_once()
    m.copy("a")
    assert b.get() == "a" and texts(h) == ["a", "b"]
    assert not m.poll_once()


def run(action, arg, h, b=None):
    out = []
    code = cli.run(action, arg, h, b, out=out.append)
    return code, "\n".join(out)


def test_cli_list_search_copy_pin_clear():
    h, b = History(), MemoryBackend()
    h.add("alpha"); h.add("beta")
    assert run("list", None, h) == (0, "  1.    beta\n  2.    alpha")
    assert run("search", "ALP", h)[1].strip().endswith("alpha")
    code, msg = run("copy", "2", h, b)
    assert code == 0 and b.get() == "alpha" and texts(h)[0] == "alpha"
    assert run("pin", "2", h) == (0, "pinned")
    assert run("clear", None, h)[0] == 0 and texts(h) == ["beta"]  # pinned "beta" survives


def test_cli_errors_are_friendly():
    h = History(); h.add("a")
    assert run("copy", "9", h, MemoryBackend())[0] == 1
    assert run("copy", "x", h, MemoryBackend())[0] == 2
    assert run("copy", None, h, MemoryBackend())[0] == 2
    assert run("search", None, h)[0] == 2
    assert run("bogus", None, h)[0] == 2
    assert run("copy", "1", h, None)[0] == 1
    assert run("list", None, History())[1] == "(history is empty)"
