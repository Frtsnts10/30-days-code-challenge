// Run: node test/test.js   (unit tests always; browser tests need `playwright` installed globally/locally)
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { normalizeUrl, buildPage, sanitizeState } = require('../page.js');

// --- unit ---
assert.strictEqual(normalizeUrl('example.com').url, 'https://example.com/');
assert.strictEqual(normalizeUrl('me@x.io').url, 'mailto:me@x.io');
assert.strictEqual(normalizeUrl('tel:+62812345').ok, true);
for (const bad of ['', 'javascript:alert(1)', 'data:text/html,hi', 'a b.com', 'http://nodot', 'ftp://x.com']) assert.strictEqual(normalizeUrl(bad).ok, false, bad);
const html = buildPage({ name: '<script>x</script>', bio: '"b"', theme: 'nope', links: [{ title: '<b>', url: 'example.com', icon: '🔗' }, { title: 'bad', url: 'javascript:1' }, { title: '', url: 'a.com' }] });
assert(!html.includes('<script>x'), 'name escaped');
assert(!/https?:\/\/(cdn|fonts)/.test(html), 'no external deps');
assert.strictEqual((html.match(/class="link"/g) || []).length, 1, 'only valid link rendered');
assert.throws(() => sanitizeState([]), /not a valid/);
assert.throws(() => sanitizeState({ links: 5 }), /list/);
assert.strictEqual(sanitizeState({ theme: 'zzz', links: [{ title: 'a', url: 'b', icon: 'x' }] }).links[0].icon, '🔗');
console.log('unit tests passed');

// --- browser ---
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('playwright missing: browser tests skipped'); process.exit(0); }
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const reqs = []; p.on('request', (r) => reqs.push(r.url()));
  await p.goto('file://' + path.resolve(__dirname, '../index.html'));
  await p.fill('#name', 'Grace Hopper'); await p.fill('#bio', 'Compiler pioneer');
  await p.click('#addLink'); await p.fill('#links .link:last-child .title', 'Blog'); await p.fill('#links .link:last-child .url', 'javascript:alert(1)');
  assert((await p.textContent('#links .link:last-child .err')).includes('allowed'), 'invalid url error shown');
  await p.fill('#links .link:last-child .url', 'blog.example.org'); await p.press('#links .link:last-child .url', 'Tab');
  assert.strictEqual(await p.inputValue('#links .link:last-child .url'), 'https://blog.example.org/');
  await p.click('#links .link:last-child .up');
  assert.strictEqual(await p.inputValue('#links .link:nth-child(2) .title'), 'Blog', 'reorder');
  await p.click('[data-theme=ocean]');
  await p.reload(); assert.strictEqual(await p.inputValue('#name'), 'Grace Hopper', 'persisted');
  const fr = p.frameLocator('#preview'); assert.strictEqual(await fr.locator('.link').count(), 3);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const f = '/tmp/lib-export.html'; await dl.saveAs(f); const out = fs.readFileSync(f, 'utf8');
  assert(out.includes('Grace Hopper') && out.includes('https://blog.example.org/') && !/<script/i.test(out), 'export content');
  // exported page works standalone, offline
  const q = await ctx.newPage(); await q.goto('file://' + f); assert.strictEqual(await q.locator('a.link').count(), 3);
  await q.setViewportSize({ width: 390, height: 780 }); await q.waitForTimeout(900); await q.screenshot({ path: path.resolve(__dirname, '../shots/exported-mobile.png') });
  // JSON round trip
  const [jd] = await Promise.all([p.waitForEvent('download'), p.click('#jsonBtn')]);
  const jp = '/tmp/lib.json'; await jd.saveAs(jp);
  p.once('dialog', (d) => d.accept()); await p.click('#reset'); assert.strictEqual(await p.inputValue('#name'), '');
  await p.setInputFiles('#importFile', jp); await p.waitForFunction(() => document.querySelector('#name').value === 'Grace Hopper');
  fs.writeFileSync('/tmp/bad.json', '{nope'); await p.setInputFiles('#importFile', '/tmp/bad.json');
  assert((await p.textContent('#toast')).includes('not valid JSON'));
  await p.waitForTimeout(900); await p.screenshot({ path: path.resolve(__dirname, '../shots/editor-desktop.png') });
  const m = await ctx.newPage(); await m.setViewportSize({ width: 390, height: 800 }); await m.goto('file://' + path.resolve(__dirname, '../index.html'));
  await m.waitForTimeout(900); await m.screenshot({ path: path.resolve(__dirname, '../shots/editor-mobile.png') });
  assert(!errs.length, errs.join()); assert(reqs.every((u) => u.startsWith('file:') || u.startsWith('about:') || u.startsWith('data:')), 'no network: ' + reqs.filter((u) => !u.startsWith('file:')));
  await b.close(); console.log('browser tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
