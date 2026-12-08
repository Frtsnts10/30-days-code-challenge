'use strict';

/**
 * Source definitions. `extract` functions are serialised and executed INSIDE the
 * browser page, so they must be self-contained (no outer-scope references).
 */

function extractHackerNews(limit) {
  const text = (el) => (el ? el.textContent.trim() : '');
  const num = (s) => {
    const m = /(\d+)/.exec(s || '');
    return m ? parseInt(m[1], 10) : 0;
  };
  const items = [];
  for (const row of document.querySelectorAll('tr.athing')) {
    if (items.length >= limit) break;
    const link = row.querySelector('span.titleline > a');
    if (!link) continue;
    const meta = row.nextElementSibling;
    const age = meta && meta.querySelector('span.age');
    const commentLinks = meta ? [...meta.querySelectorAll('.subline a')] : [];
    const last = commentLinks[commentLinks.length - 1];
    const isComments = last && /comment|discuss/i.test(last.textContent);
    items.push({
      title: text(link),
      url: link.href,
      domain: text(row.querySelector('.sitestr')),
      points: num(text(meta && meta.querySelector('.score'))),
      author: text(meta && meta.querySelector('.hnuser')),
      comments: isComments ? num(last.textContent) : 0,
      commentsUrl: isComments ? last.href : '',
      time: age ? age.getAttribute('title') || '' : '',
      tags: [],
      summary: '',
      image: '',
    });
  }
  return items;
}

function extractLobsters(limit) {
  const text = (el) => (el ? el.textContent.trim() : '');
  const num = (s) => {
    const m = /(\d+)/.exec(s || '');
    return m ? parseInt(m[1], 10) : 0;
  };
  const items = [];
  for (const li of document.querySelectorAll('li.story')) {
    if (items.length >= limit) break;
    const link = li.querySelector('a.u-url');
    if (!link) continue;
    const comments = li.querySelector('.comments_label a');
    const time = li.querySelector('time');
    items.push({
      title: text(link),
      url: link.href,
      domain: text(li.querySelector('.domain')),
      points: num(text(li.querySelector('.score'))),
      author: text(li.querySelector('a.u-author')),
      comments: num(text(comments)),
      commentsUrl: comments ? comments.href : '',
      time: time ? time.getAttribute('datetime') || time.getAttribute('title') || '' : '',
      tags: [...li.querySelectorAll('a.tag')].map((t) => t.textContent.trim()),
      summary: '',
      image: '',
    });
  }
  return items;
}

/** Generic extractor driven by CSS selectors (used for --url sources). */
function extractGeneric(limit, sel) {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const items = [];
  for (const node of document.querySelectorAll(sel.item)) {
    if (items.length >= limit) break;
    const titleEl = sel.title ? node.querySelector(sel.title) : node;
    const linkEl = sel.link ? node.querySelector(sel.link) : (titleEl && titleEl.closest('a')) || node.querySelector('a');
    const title = text(titleEl);
    if (!title || !linkEl || !linkEl.href) continue;
    const img = sel.image ? node.querySelector(sel.image) : null;
    items.push({
      title,
      url: linkEl.href,
      domain: '',
      points: 0,
      author: '',
      comments: 0,
      commentsUrl: '',
      time: '',
      tags: [],
      summary: sel.summary ? text(node.querySelector(sel.summary)) : '',
      image: img ? img.currentSrc || img.src || '' : '',
    });
  }
  return items;
}

const BUILTIN = {
  hackernews: {
    id: 'hackernews',
    label: 'Hacker News',
    url: 'https://news.ycombinator.com/',
    waitFor: 'tr.athing',
    extract: extractHackerNews,
    args: [],
  },
  lobsters: {
    id: 'lobsters',
    label: 'Lobsters',
    url: 'https://lobste.rs/',
    waitFor: 'li.story',
    extract: extractLobsters,
    args: [],
  },
};

function listBuiltin() {
  return Object.keys(BUILTIN);
}

function getBuiltin(id) {
  return BUILTIN[id] || null;
}

/** Build a custom source from CLI options. */
function customSource({ url, label, item, title, link, summary, image }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid --url: "${url}"`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('--url must start with http:// or https://');
  if (!item) throw new Error('A custom --url source needs --item "<css selector for each article>"');
  return {
    id: 'custom:' + parsed.hostname,
    label: label || parsed.hostname,
    url: parsed.href,
    waitFor: item,
    extract: extractGeneric,
    args: [{ item, title, link, summary, image }],
  };
}

module.exports = { listBuiltin, getBuiltin, customSource, extractHackerNews, extractLobsters, extractGeneric };
