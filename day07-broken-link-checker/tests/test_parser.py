import pytest

from linkchecker.parser import (clean_url, extract_links, host_key, is_internal,
                                normalize_start_url, path_allowed, robots_disallowed)

HTML = """
<html><head><base href="/docs/"><link rel="stylesheet" href="style.css"></head><body>
<a href="intro.html">Intro  page</a>
<a href="/abs#top">Abs</a>
<a href="#only-fragment">skip</a>
<a href="mailto:a@b.c">mail</a>
<a href="javascript:void(0)">js</a>
<a href="https://other.com/x">Other</a>
<a href="intro.html">dup</a>
<a href="pic.html"><img src="p.png" alt="Logo"></a>
<img src="p.png" alt="pic"><script src="app.js"></script>
</body></html>
"""


def test_extract_default_only_anchors():
    links = extract_links(HTML, "https://site.com/index.html")
    urls = [l.url for l in links]
    assert urls == ["https://site.com/docs/intro.html", "https://site.com/abs",
                    "https://other.com/x", "https://site.com/docs/pic.html"]
    assert links[0].text == "Intro page"
    assert links[3].text == "[image] Logo"


def test_extract_assets():
    urls = {l.url for l in extract_links(HTML, "https://site.com/", include_assets=True)}
    assert "https://site.com/docs/p.png" in urls
    assert "https://site.com/docs/app.js" in urls
    assert "https://site.com/docs/style.css" in urls


def test_normalize_start_url():
    assert normalize_start_url("example.com") == "https://example.com/"
    assert normalize_start_url("http://example.com/a#x") == "http://example.com/a"
    for bad in ("", "   ", "ftp://x.com", "https://"):
        with pytest.raises(ValueError):
            normalize_start_url(bad)


def test_host_helpers():
    assert host_key("https://WWW.Example.com/x") == "example.com"
    assert is_internal("https://example.com/a", "https://www.example.com/")
    assert not is_internal("https://sub.example.com/", "https://example.com/")
    assert clean_url("https://a.com") == "https://a.com/"


def test_robots():
    rules = robots_disallowed("User-agent: *\nDisallow: /private # c\nDisallow:\nUser-agent: bot\nDisallow: /x")
    assert rules == ["/private"]
    assert not path_allowed("https://a.com/private/page", rules)
    assert path_allowed("https://a.com/public", rules)
