import asyncio
import csv

from aiohttp import web

from linkchecker.cli import main
from linkchecker.crawler import BROKEN, OK, REDIRECT, SKIPPED, WARNING, Crawler, CrawlOptions
from linkchecker.report import write_csv

PAGES = {
    "/": '<a href="/a">A</a> <a href="/missing">Missing</a> <a href="/redir">Redir</a> '
         '<a href="/private/x">Private</a> <a href="/flaky">Flaky</a> <a href="/file.pdf">PDF</a> '
         '<a href="mailto:x@y.z">m</a> <a href="http://127.0.0.1:{ext}/ok">ext ok</a> '
         '<a href="http://127.0.0.1:{ext}/bad">ext bad</a> <a href="http://127.0.0.1:{ext}/nohead">nohead</a> '
         '<a href="http://127.0.0.1:{ext}/blocked">blocked</a> <a href="http://127.0.0.1:1/dead">dead host</a>',
    "/a": '<a href="/">home</a> <a href="/b">B</a> <a href="/missing">Missing again</a>',
    "/b": '<a href="/c">C</a>',
    "/c": '<a href="/d">D</a>',
    "/d": "<p>end</p>",
}


async def start_servers():
    hits = {"flaky": 0}

    async def page(request):
        body = PAGES.get(request.path)
        if body is None:
            raise web.HTTPNotFound()
        return web.Response(text=body.replace("{ext}", str(request.app["ext"])), content_type="text/html")

    async def robots(request):
        return web.Response(text="User-agent: *\nDisallow: /private")

    async def redir(request):
        raise web.HTTPMovedPermanently("/a")

    async def flaky(request):
        hits["flaky"] += 1
        if hits["flaky"] < 2:
            raise web.HTTPInternalServerError()
        return web.Response(text="<p>ok</p>", content_type="text/html")

    async def pdf(request):
        return web.Response(body=b"%PDF-1.4", content_type="application/pdf")

    site = web.Application()
    ext = web.Application()
    for path in PAGES:
        site.router.add_get(path, page)
    site.router.add_get("/robots.txt", robots)
    site.router.add_get("/redir", redir)
    site.router.add_get("/flaky", flaky)
    site.router.add_get("/file.pdf", pdf)

    async def ok(request):
        return web.Response(text="ok")

    async def blocked(request):
        raise web.HTTPForbidden()

    async def nohead(request):
        if request.method == "HEAD":
            raise web.HTTPMethodNotAllowed("HEAD", ["GET"])
        return web.Response(text="ok")

    ext.router.add_get("/ok", ok)
    ext.router.add_get("/blocked", blocked)
    ext.router.add_route("*", "/nohead", nohead)

    runners, ports = [], []
    for app in (ext, site):
        runner = web.AppRunner(app)
        await runner.setup()
        s = web.TCPSite(runner, "127.0.0.1", 0)
        await s.start()
        runners.append(runner)
        ports.append(s._server.sockets[0].getsockname()[1])
    site["ext"] = ports[0]  # noqa
    return runners, ports[1]


def crawl(**kw):
    async def go():
        runners, port = await start_servers()
        try:
            opts = CrawlOptions(timeout=5, retries=2, **kw)
            return port, await Crawler(f"http://localhost:{port}/", opts).run()
        finally:
            for r in runners:
                await r.cleanup()
    return asyncio.run(go())


def state_of(report, suffix):
    return next(r for u, r in report.results.items() if u.endswith(suffix))


def test_full_crawl_classification():
    port, rep = crawl()
    assert state_of(rep, "/a").state == OK
    assert state_of(rep, "/missing").state == BROKEN and state_of(rep, "/missing").status == 404
    assert state_of(rep, "/redir").state == REDIRECT
    assert state_of(rep, "/flaky").state == OK            # recovered after a 500 retry
    assert state_of(rep, "/file.pdf").state == OK         # non-HTML is not parsed
    assert state_of(rep, "/private/x").state == SKIPPED   # robots.txt
    assert state_of(rep, "/ok").state == OK
    assert state_of(rep, "/bad").state == BROKEN
    assert state_of(rep, "/nohead").state == OK           # HEAD 405 -> GET fallback
    assert state_of(rep, "/blocked").state == WARNING
    dead = state_of(rep, "/dead")
    assert dead.state == BROKEN and "connection" in dead.error
    assert not any(u.startswith("mailto") for u in rep.results)
    # /missing is linked from two pages: two rows, one check
    rows = [e for e, r in rep.rows() if r.url.endswith("/missing")]
    assert len(rows) == 2


def test_depth_limit():
    _, rep = crawl(max_depth=1)
    urls = " ".join(rep.results)
    assert "/b" in urls and "/c" not in urls


def test_max_pages_and_internal_only():
    _, rep = crawl(max_pages=2, check_external=False)
    assert rep.count(SKIPPED) > 0
    assert state_of(rep, "/ok").state == SKIPPED


def test_csv_export(tmp_path):
    _, rep = crawl()
    out = tmp_path / "sub" / "r.csv"
    n = write_csv(rep, str(out))
    rows = list(csv.DictReader(open(out, encoding="utf-8-sig")))
    assert n == len(rows) > 0
    assert {r["result"] for r in rows} <= {"broken", "warning"}
    assert any(r["status_code"] == "404" for r in rows)
    n_all = write_csv(rep, str(out), include_all=True)
    assert n_all > n


def test_cli_exit_codes(tmp_path, capsys):
    assert main(["not a url ftp://", "--no-progress"]) == 2
    assert main(["http://localhost:1/", "-r", "0", "-t", "2", "-o", str(tmp_path / "x.csv")]) == 2
    assert main(["example.com", "-c", "0"]) == 2
