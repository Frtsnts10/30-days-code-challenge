const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loadConfig = require('../src/config');
const Store = require('../src/store');
const Monitor = require('../src/monitor');
const createApp = require('../src/app');
const { isPrivateIp } = require('../src/validate');

let target, api, app, mon, tmp, base, tbase;
let mode = 'up'; // flips the test target between up/down

before(async () => {
  target = http.createServer((req, res) => {
    if (req.url === '/slow') return setTimeout(() => res.end('slow'), 1500);
    if (req.url === '/redirect') { res.writeHead(302, { location: 'http://169.254.169.254/' }); return res.end(); }
    if (req.url === '/toggle') { res.statusCode = mode === 'up' ? 200 : 503; return res.end('x'); }
    res.end('ok');
  });
  await new Promise((r) => target.listen(0, '127.0.0.1', r));
  tbase = `http://127.0.0.1:${target.address().port}`;

  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uptime-'));
  const cfg = loadConfig({ DATA_FILE: path.join(tmp, 'd.json'), MAX_HISTORY: '10', MIN_INTERVAL_SEC: '1' });
  app = { cfg, store: new Store(cfg.dataFile).load() };
  mon = new Monitor(app.store, cfg);
  api = await new Promise((r) => { const s = createApp(mon, cfg).listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${api.address().port}/api`;
});
after(() => { api.close(); target.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const call = async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: r.status === 204 ? null : await r.json() };
};
const mk = async (extra = {}) => (await call('POST', '/monitors', { name: 'T', url: `${tbase}/`, ...extra })).body;

test('rejects invalid input with friendly errors', async () => {
  for (const bad of [{ url: 'ftp://x.com' }, { url: 'file:///etc/passwd' }, { url: 'nope' }, { url: 'http://u:p@x.com' }, { name: '' }, { intervalSec: 0 }, { timeoutMs: 'abc' }, { expectedStatus: 700 }]) {
    const r = await call('POST', '/monitors', { name: 'T', url: 'http://example.com', ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.ok(r.body.error);
  }
  const r = await fetch(base + '/monitors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(r.status, 400);
});

test('up check records response time', async () => {
  const m = await mk();
  await new Promise((r) => setTimeout(r, 100)); // let the automatic first check finish
  const r = await call('POST', `/monitors/${m.id}/check`);
  assert.equal(r.body.ok, true); assert.equal(r.body.status, 200); assert.ok(r.body.ms >= 0);
});

test('down check, incident opens then resolves, uptime computed', async () => {
  const m = await mk({ url: `${tbase}/toggle` });
  mode = 'down';
  await mon.check(m.id); // may race with the immediate first check; run until we have a down result
  await new Promise((r) => setTimeout(r, 50)); await mon.check(m.id);
  let d = (await call('GET', '/dashboard')).body;
  assert.equal(d.monitors.find((x) => x.id === m.id).status, 'down');
  assert.ok(d.incidents.find((i) => i.monitorId === m.id && !i.end));
  mode = 'up';
  await mon.check(m.id);
  d = (await call('GET', '/dashboard')).body;
  const s = d.monitors.find((x) => x.id === m.id);
  assert.equal(s.status, 'up');
  assert.ok(d.incidents.find((i) => i.monitorId === m.id && i.end));
  assert.ok(s.uptime24h > 0 && s.uptime24h < 100);
});

test('timeout is reported', async () => {
  const m = await mk({ url: `${tbase}/slow`, timeoutMs: 200 });
  await new Promise((r) => setTimeout(r, 300)); // let the auto first check finish
  const r = await mon.check(m.id);
  assert.equal(r.ok, false); assert.match(r.error, /Timed out/);
});

test('redirects are not followed; wrong status fails, matching expectedStatus passes', async () => {
  const m = await mk({ url: `${tbase}/redirect` });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await mon.check(m.id)).status, 302);
  assert.equal((await mon.check(m.id)).ok, false);
  await call('PUT', `/monitors/${m.id}`, { name: 'T', url: `${tbase}/redirect`, expectedStatus: 302 });
  assert.equal((await mon.check(m.id)).ok, true);
});

test('history is capped, pause/resume/delete work, data persists atomically', async () => {
  const m = await mk();
  await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 15; i++) await mon.check(m.id);
  assert.equal((await call('GET', `/monitors/${m.id}/history?limit=500`)).body.length, 10);
  assert.equal((await call('POST', `/monitors/${m.id}/pause`)).body.paused, true);
  assert.equal((await call('POST', `/monitors/${m.id}/resume`)).body.paused, false);
  await app.store.save();
  const saved = JSON.parse(fs.readFileSync(app.cfg.dataFile, 'utf8'));
  assert.ok(saved.monitors.find((x) => x.id === m.id));
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.endsWith('.tmp')), []);
  assert.equal((await call('DELETE', `/monitors/${m.id}`)).status, 204);
  assert.equal((await call('DELETE', `/monitors/${m.id}`)).status, 404);
  assert.equal((await call('GET', `/monitors/${m.id}/history`)).status, 404);
});

test('paused monitors are skipped by the scheduler; active ones are checked', async () => {
  const a = await mk({ intervalSec: 1 }); const b = await mk({ intervalSec: 1 });
  await call('POST', `/monitors/${b.id}/pause`);
  await new Promise((r) => setTimeout(r, 150));
  const before = mon.d.checks[b.id].length;
  mon.lastRun.clear(); mon.tick();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(mon.d.checks[b.id].length, before);
  assert.ok(mon.d.checks[a.id].length >= 2);
});

test('SSRF guard blocks private targets when ALLOW_PRIVATE_HOSTS=false', async () => {
  assert.ok(isPrivateIp('127.0.0.1') && isPrivateIp('10.1.2.3') && isPrivateIp('169.254.169.254') && isPrivateIp('::1') && isPrivateIp('192.168.0.1'));
  assert.ok(!isPrivateIp('8.8.8.8'));
  const { runCheck } = require('../src/checker');
  const r = await runCheck({ url: `${tbase}/`, timeoutMs: 1000, expectedStatus: 200 }, { allowPrivateHosts: false });
  assert.equal(r.ok, false); assert.match(r.error, /private/);
});

test('corrupt data file is moved aside, not overwritten', () => {
  const f = path.join(tmp, 'bad.json'); fs.writeFileSync(f, '{oops');
  const s = new Store(f).load();
  assert.deepEqual(s.data.monitors, []);
  assert.ok(fs.readdirSync(tmp).some((x) => x.startsWith('bad.json.corrupt-')));
});
