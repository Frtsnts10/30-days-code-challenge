import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def client(tmp_path):
    return TestClient(create_app(str(tmp_path / "t.db"), base_url=""), follow_redirects=False)


def make(client, url="https://example.com/x", alias=""):
    return client.post("/shorten", data={"url": url, "alias": alias})


def test_shorten_random_and_redirect(client):
    r = make(client)
    assert r.status_code == 303
    code = r.headers["location"].split("/")[2].split("?")[0]
    assert len(code) == 6
    go = client.get(f"/{code}", headers={"referer": "https://news.test/a"})
    assert go.status_code == 307 and go.headers["location"] == "https://example.com/x"


def test_custom_alias_and_duplicate(client):
    assert make(client, alias="my-link").status_code == 303
    assert client.get("/my-link").headers["location"] == "https://example.com/x"
    r = make(client, alias="my-link")
    assert r.status_code == 409 and "already taken" in r.text


@pytest.mark.parametrize("url", ["", "ftp://x.com", "javascript:alert(1)", "example.com", "http://", "http://a:99999999/",
                                 "https://testserver/abc", "http://TESTSERVER:80/"])
def test_invalid_urls_rejected(client, url):
    r = make(client, url=url)
    assert r.status_code == 400 and 'role="alert"' in r.text


@pytest.mark.parametrize("alias", ["ab", "has space", "bad/slash", "stats", "x" * 33])
def test_invalid_alias(client, alias):
    assert make(client, alias=alias).status_code == 400


def test_stats_counts_and_referrers(client):
    make(client, alias="abc")
    client.get("/abc", headers={"referer": "https://news.test/a"})
    client.get("/abc")
    r = client.get("/stats/abc")
    assert r.status_code == 200
    assert '<div class="big">2</div>' in r.text and "https://news.test/a" in r.text and "<svg" in r.text


def test_list_and_delete(client, tmp_path):
    make(client, alias="abc")
    assert "/abc" in client.get("/").text
    client.get("/abc")
    assert client.post("/delete/abc").status_code == 303
    assert client.get("/abc").status_code == 404
    assert client.get("/stats/abc").status_code == 404
    con = sqlite3.connect(tmp_path / "t.db")
    assert con.execute("SELECT COUNT(*) FROM clicks").fetchone()[0] == 0  # cascade


def test_unknown_code_404(client):
    assert client.get("/nope").status_code == 404
