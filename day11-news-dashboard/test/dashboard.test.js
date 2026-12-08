'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { renderDashboard, safeUrl } = require('../src/render');
const { normalise, friendly } = require('../src/scraper');
const sources = require('../src/sources');
const { build } = require('../src/index');

const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');

test('safeUrl blocks non-http schemes', () => {
  assert.strictEqual(safeUrl('javascript:alert(1)'), '#');
  assert.strictEqual(safeUrl('https://a.com/?a=1&b=2'), 'https://a.com/?a=1&amp;b=2');
});

test('normalise dedupes, drops invalid and derives domain', () => {
  const src = { label: 'T', id: 't' };
  const out = normalise(
    [
      { title: ' A  b ', url: 'https://www.x.com/1' },
      { title: 'dup', url: 'https://www.x.com/1' },
      { title: 'bad', url: 'javascript:1' },
      { title: '', url: 'https://x.com/2' },
    ],
    src
  );
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].title, 'A b');
  assert.strictEqual(out[0].domain, 'x.com');
});

test('renderDashboard escapes HTML and shows failed sources', () => {
  const items = [{ title: '<img src=x onerror=1>', url: 'https://x.com', domain: 'x.com', points: 5, comments: 2, commentsUrl: 'https://x.com/c', author: 'me', time: '', tags: ['t'], summary: '', image: '', source: 'S', sourceId: 's' }];
  const html = renderDashboard(items, [{ id: 's', label: 'S', count: 1, error: null }, { id: 'f', label: 'Fail', count: 0, error: 'boom' }], { title: 'T<>' });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
  assert.ok(html.includes('1 source(s) failed'));
  assert.ok(html.includes('<title>T&lt;&gt;</title>'));
});

test('custom source validation', () => {
  assert.throws(() => sources.customSource({ url: 'nope', item: 'a' }), /Invalid --url/);
  assert.throws(() => sources.customSource({ url: 'ftp://x.com', item: 'a' }), /http/);
  assert.throws(() => sources.customSource({ url: 'https://x.com' }), /--item/);
});

test('friendly maps network errors', () => {
  assert.match(friendly(new Error('net::ERR_NAME_NOT_RESOLVED at x')), /resolve/);
  assert.match(friendly(new Error('Navigation timeout of 100 ms exceeded')), /Timed out/);
});

// ---- Browser integration tests (skipped automatically when Chrome is unavailable) ----
let server, base, chromeOk = true;

test.before(async () => {
  server = http.createServer((req, res) => {
    const map = { '/hn': 'hn.html', '/lobsters': 'lobsters.html', '/blog': 'blog.html' };
    if (map[req.url]) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(fx(map[req.url]));
    }
    res.writeHead(req.url === '/empty' ? 200 : 404, { 'content-type': 'text/html' });
    res.end('<html><body>nothing</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    const puppeteer = require('puppeteer');
    const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    await b.close();
  } catch {
    chromeOk = false;
  }
});
test.after(() => server && server.close());

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'newsdash-'));

test('end-to-end scrape of HN, Lobsters and a custom site', async (t) => {
  if (!chromeOk) return t.skip('Chrome not available');
  const dir = tmp();
  const hn = { ...sources.getBuiltin('hackernews'), url: base + '/hn' };
  const lob = { ...sources.getBuiltin('lobsters'), url: base + '/lobsters' };
  const blog = sources.customSource({ url: base + '/blog', item: 'article', title: 'h2', summary: '.s', label: 'Blog' });
  const out = path.join(dir, 'sub', 'index.html');
  const jsonFile = path.join(dir, 'news.json');
  const res = await build({ sourceList: [hn, lob, blog], limit: 10, timeout: 10000, retries: 0, out, json: jsonFile, title: 'Test' });
  assert.strictEqual(res.items.length, 5);
  const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const h1 = data.items.find((i) => i.title.startsWith('Rust 2.0'));
  assert.deepStrictEqual([h1.points, h1.comments, h1.author, h1.domain], [123, 45, 'alice', 'example.org']);
  const l = data.items.find((i) => i.sourceId === 'lobsters');
  assert.deepStrictEqual([l.points, l.comments, l.tags], [42, 9, ['go', 'programming']]);
  const b = data.items.filter((i) => i.source === 'Blog');
  assert.strictEqual(b.length, 2);
  assert.strictEqual(b[0].summary, 'Summary one');
  const html = fs.readFileSync(out, 'utf8');
  assert.ok(html.includes('Go generics deep dive'));
  assert.ok(!html.includes('<script>alert(1)</script> headline'));
});

test('one failing source does not break the others', async (t) => {
  if (!chromeOk) return t.skip('Chrome not available');
  const dir = tmp();
  const hn = { ...sources.getBuiltin('hackernews'), url: base + '/hn' };
  const bad = { ...sources.getBuiltin('lobsters'), url: base + '/missing' };
  const out = path.join(dir, 'index.html');
  const res = await build({ sourceList: [hn, bad], limit: 5, timeout: 3000, retries: 0, out });
  assert.strictEqual(res.items.length, 2);
  assert.ok(res.meta.find((m) => m.id === 'lobsters').error);
  assert.ok(fs.readFileSync(out, 'utf8').includes('1 source(s) failed'));
});

test('all sources failing leaves the old dashboard untouched', async (t) => {
  if (!chromeOk) return t.skip('Chrome not available');
  const dir = tmp();
  const out = path.join(dir, 'index.html');
  fs.writeFileSync(out, 'OLD');
  const bad = { ...sources.getBuiltin('lobsters'), url: base + '/empty' };
  await assert.rejects(build({ sourceList: [bad], limit: 5, timeout: 2000, retries: 0, out }), /No articles/);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'OLD');
});
