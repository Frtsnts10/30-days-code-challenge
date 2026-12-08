'use strict';

const puppeteer = require('puppeteer');

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 newsdash/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Remove duplicate items (same URL) and clean up fields. */
function normalise(items, source) {
  const seen = new Set();
  const out = [];
  for (const raw of items || []) {
    const title = String(raw.title || '').replace(/\s+/g, ' ').trim();
    const url = String(raw.url || '').trim();
    if (!title || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    let domain = raw.domain || '';
    if (!domain) {
      try {
        domain = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        domain = '';
      }
    }
    out.push({
      title,
      url,
      domain,
      points: Number(raw.points) || 0,
      author: raw.author || '',
      comments: Number(raw.comments) || 0,
      commentsUrl: raw.commentsUrl || '',
      time: raw.time || '',
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      summary: raw.summary || '',
      image: /^https?:\/\//i.test(raw.image || '') ? raw.image : '',
      source: source.label,
      sourceId: source.id,
    });
  }
  return out;
}

/** Scrape one source in its own page, with retries. Never throws: returns {items, error}. */
async function scrapeSource(browser, source, { limit, timeout, retries, onLog }) {
  let lastError = null;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const page = await browser.newPage();
    try {
      await page.setUserAgent({ userAgent: UA });
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const type = req.resourceType();
        // Skip heavy resources we never use: faster and lighter on the site.
        if (['font', 'media'].includes(type) || (type === 'image' && !source.args.some((a) => a.image))) {
          req.abort().catch(() => {});
        } else {
          req.continue().catch(() => {});
        }
      });
      const response = await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout });
      if (response && response.status() >= 400) {
        throw new Error(`HTTP ${response.status()} from ${source.url}`);
      }
      try {
        await page.waitForSelector(source.waitFor, { timeout });
      } catch {
        throw new Error(`No articles found (selector "${source.waitFor}" never appeared). The site layout may have changed.`);
      }
      const raw = await page.evaluate(source.extract, limit, ...source.args);
      const items = normalise(raw, source);
      if (items.length === 0) throw new Error('Page loaded but no valid articles could be extracted.');
      return { items, error: null, attempts: attempt };
    } catch (err) {
      lastError = friendly(err);
      if (onLog) onLog(`  attempt ${attempt}/${retries + 1} failed for ${source.label}: ${lastError}`);
      if (attempt <= retries) await sleep(800 * attempt);
    } finally {
      await page.close().catch(() => {});
    }
  }
  return { items: [], error: lastError, attempts: retries + 1 };
}

function friendly(err) {
  const m = String((err && err.message) || err);
  if (/ERR_NAME_NOT_RESOLVED/.test(m)) return 'Could not resolve the host name (check your internet connection / URL).';
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(m)) return 'No internet connection.';
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY/.test(m)) return 'Proxy/tunnel connection failed (check your proxy or firewall settings).';
  if (/ERR_CONNECTION_REFUSED/.test(m)) return 'Connection refused by the server.';
  if (/ERR_CERT/.test(m)) return 'TLS certificate problem while connecting.';
  if (/Timeout|timeout/.test(m)) return 'Timed out while loading the page (try --timeout 60).';
  return m.split('\n')[0];
}

/** Launch Chrome, scrape all sources (in parallel, bounded), always close the browser. */
async function scrapeAll(sources, opts) {
  const { limit = 20, timeout = 30000, retries = 1, concurrency = 3, onLog = null } = opts || {};
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  } catch (err) {
    const e = new Error(
      'Could not start Chrome/Chromium: ' +
        String(err.message).split('\n')[0] +
        '\nFix: run "npx puppeteer browsers install chrome" or set PUPPETEER_EXECUTABLE_PATH to a Chrome binary.'
    );
    e.code = 'NO_BROWSER';
    throw e;
  }
  try {
    const results = new Array(sources.length);
    let next = 0;
    const worker = async () => {
      while (next < sources.length) {
        const i = next++;
        const t0 = Date.now();
        const res = await scrapeSource(browser, sources[i], { limit, timeout, retries, onLog });
        results[i] = { source: sources[i], ...res, ms: Date.now() - t0 };
        if (opts && opts.onDone) opts.onDone(results[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, sources.length) }, worker));
    return results;
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { scrapeAll, scrapeSource, normalise, friendly };
