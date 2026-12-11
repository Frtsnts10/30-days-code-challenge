// End-to-end test: renders QR codes in headless Chromium and decodes them with jsQR.
// Usage: npm i jsqr playwright (outside the app) then: node tests/e2e.js
const { chromium } = require('playwright');
const jsQR = require('jsqr');
const path = require('path');
const url = 'file://' + path.resolve(__dirname, '..', 'index.html');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

async function decode(page) {
  const d = await page.evaluate(() => { const c = document.getElementById('canvas'); return { w: c.width, h: c.height, a: Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data) }; });
  const r = jsQR(Uint8ClampedArray.from(d.a), d.w, d.h);
  return r && r.data;
}

(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ acceptDownloads: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  ok(await page.locator('#dl-png').isDisabled(), 'buttons disabled while empty');

  for (const shape of ['square', 'round', 'dot']) {
    await page.selectOption('#shape', shape);
    await page.fill('#text', 'https://example.com/héllo ✓');
    await page.waitForTimeout(250);
    ok(await decode(page) === 'https://example.com/héllo ✓', `text decodes (${shape}, UTF-8)`);
  }
  await page.selectOption('#shape', 'square');

  await page.click('[data-type=wifi]');
  await page.fill('#ssid', 'My;Net'); await page.fill('#wpass', 'p:ass,1');
  await page.waitForTimeout(250);
  ok(await decode(page) === 'WIFI:T:WPA;S:My\\;Net;P:p\\:ass\\,1;;', 'wifi payload escaped');

  await page.click('[data-type=email]');
  await page.fill('#eto', 'bad');
  await page.waitForTimeout(250);
  ok((await page.textContent('#status')).includes('valid'), 'invalid email shows error');
  await page.fill('#eto', 'a@b.co'); await page.fill('#esub', 'Hi there');
  await page.waitForTimeout(250);
  ok(await decode(page) === 'mailto:a@b.co?subject=Hi%20there', 'mailto payload');

  await page.click('[data-type=text]');
  await page.fill('#text', 'x'.repeat(5000));
  await page.waitForTimeout(250);
  ok((await page.textContent('#status')).includes('Too much data') && await page.locator('#dl-png').isDisabled(), 'overflow handled');
  await page.fill('#text', 'download me');
  await page.waitForTimeout(250);
  const [png] = await Promise.all([page.waitForEvent('download'), page.click('#dl-png')]);
  ok(/^qr-.*\.png$/.test(png.suggestedFilename()), 'PNG download');
  const [svg] = await Promise.all([page.waitForEvent('download'), page.click('#dl-svg')]);
  const txt = require('fs').readFileSync(await svg.path(), 'utf8');
  ok(/^qr-.*\.svg$/.test(svg.suggestedFilename()) && txt.includes('<svg') && txt.includes('<rect'), 'SVG download');
  await page.screenshot({ path: process.env.SHOT || '/tmp/qr.png', fullPage: true });
  ok(errors.length === 0, 'no page errors ' + errors.join(','));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
