'use strict';

const fs = require('fs');
const path = require('path');
const sources = require('./sources');
const { scrapeAll } = require('./scraper');
const { renderDashboard } = require('./render');

/** Write a file atomically so a crash never leaves a half-written dashboard. */
function writeAtomic(file, content) {
  const dir = path.dirname(path.resolve(file));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

/** Scrape sources and write the dashboard (+ optional JSON). Returns a summary. */
async function build({ sourceList, limit, timeout, retries, out, json, title, onLog, onDone }) {
  const results = await scrapeAll(sourceList, { limit, timeout, retries, onLog, onDone });
  const items = results.flatMap((r) => r.items);
  const meta = results.map((r) => ({ id: r.source.id, label: r.source.label, count: r.items.length, error: r.error }));
  if (items.length === 0) {
    const err = new Error('No articles could be scraped from any source; the existing dashboard was left untouched.');
    err.results = results;
    throw err;
  }
  const generatedAt = new Date();
  writeAtomic(out, renderDashboard(items, meta, { title, generatedAt }));
  if (json) writeAtomic(json, JSON.stringify({ generatedAt: generatedAt.toISOString(), sources: meta, items }, null, 2));
  return { items, meta, results, out };
}

module.exports = { build, writeAtomic, sources, renderDashboard };
