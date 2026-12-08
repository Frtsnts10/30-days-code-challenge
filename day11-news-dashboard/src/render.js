'use strict';

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Only allow http(s) links in href/src to avoid javascript: URLs from scraped data. */
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '#');

const PALETTE = ['#6366f1', '#f97316', '#10b981', '#ec4899', '#0ea5e9', '#eab308', '#8b5cf6', '#ef4444'];

function formatTime(t) {
  if (!t) return '';
  const d = new Date(String(t).split(' ')[0]);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
}

function card(item, idx, color) {
  const meta = [];
  if (item.points) meta.push(`<span title="Points">▲ ${item.points}</span>`);
  if (item.commentsUrl || item.comments) {
    const label = `💬 ${item.comments}`;
    meta.push(item.commentsUrl ? `<a href="${safeUrl(item.commentsUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>` : `<span>${label}</span>`);
  }
  if (item.author) meta.push(`<span>by ${esc(item.author)}</span>`);
  const when = formatTime(item.time);
  if (when) meta.push(`<span>${esc(when)}</span>`);
  const tags = (item.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  const img = item.image ? `<img class="thumb" loading="lazy" src="${safeUrl(item.image)}" alt="" onerror="this.remove()">` : '';
  const search = [item.title, item.domain, item.source, item.author, (item.tags || []).join(' ')].join(' ').toLowerCase();
  return `
    <article class="card" data-source="${esc(item.sourceId)}" data-points="${item.points}" data-comments="${item.comments}" data-order="${idx}" data-search="${esc(search)}" style="--accent:${color}">
      ${img}
      <div class="card-body">
        <div class="card-top"><span class="badge">${esc(item.source)}</span>${item.domain ? `<span class="domain">${esc(item.domain)}</span>` : ''}</div>
        <h3><a href="${safeUrl(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a></h3>
        ${item.summary ? `<p class="summary">${esc(item.summary)}</p>` : ''}
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        <div class="meta">${meta.join('')}</div>
      </div>
    </article>`;
}

/**
 * Render the dashboard.
 * @param {object[]} items   normalised articles
 * @param {object[]} sources [{id,label,count,error}]
 * @param {object}   opts    {title, generatedAt}
 */
function renderDashboard(items, sources, opts = {}) {
  const title = opts.title || 'News Dashboard';
  const generatedAt = opts.generatedAt instanceof Date ? opts.generatedAt : new Date();
  const colors = {};
  sources.forEach((s, i) => (colors[s.id] = PALETTE[i % PALETTE.length]));
  const cards = items.map((it, i) => card(it, i, colors[it.sourceId] || PALETTE[0])).join('');
  const chips = sources
    .map(
      (s) =>
        `<button class="chip${s.error ? ' failed' : ''}" data-chip="${esc(s.id)}" style="--accent:${colors[s.id]}" aria-pressed="true" ${s.error ? `title="${esc(s.error)}"` : ''}>${esc(s.label)} <b>${s.count}</b></button>`
    )
    .join('');
  const failed = sources.filter((s) => s.error);
  const warn = failed.length
    ? `<div class="warn" role="status">⚠️ ${failed.length} source(s) failed: ${failed.map((s) => `<b>${esc(s.label)}</b> (${esc(s.error)})`).join('; ')}</div>`
    : '';
  const stamp = generatedAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#f5f6fa;--surface:#fff;--text:#14171f;--muted:#6b7280;--border:#e5e7eb;--shadow:0 1px 3px rgba(16,24,40,.08),0 8px 24px -12px rgba(16,24,40,.12)}
:root[data-theme=dark]{--bg:#0d1117;--surface:#161b22;--text:#e6edf3;--muted:#8b949e;--border:#30363d;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0d1117;--surface:#161b22;--text:#e6edf3;--muted:#8b949e;--border:#30363d;--shadow:0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:0 16px 48px}
header{padding:32px 0 16px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
h1{margin:0;font-size:clamp(1.6rem,4vw,2.2rem);letter-spacing:-.02em}
h1 span{background:linear-gradient(90deg,#6366f1,#ec4899);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:var(--muted);font-size:.9rem;margin-top:4px}
button{font:inherit;color:inherit;cursor:pointer}
.icon-btn{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:8px 12px;box-shadow:var(--shadow)}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0 18px;align-items:center}
.toolbar input,.toolbar select{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:10px 12px;font:inherit}
.toolbar input{flex:1 1 220px;min-width:0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px}
.chip{background:var(--surface);border:1px solid var(--border);border-left:4px solid var(--accent);border-radius:999px;padding:6px 14px;font-size:.9rem}
.chip b{color:var(--muted);font-weight:600;margin-left:4px}
.chip[aria-pressed=false]{opacity:.45}
.chip.failed{border-style:dashed}
.warn{background:#fef3c7;color:#78350f;border:1px solid #fcd34d;padding:10px 14px;border-radius:10px;margin-bottom:16px;font-size:.9rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:16px}
.card{background:var(--surface);border:1px solid var(--border);border-top:3px solid var(--accent);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;display:flex;flex-direction:column;transition:transform .15s}
.card:hover{transform:translateY(-3px)}
.thumb{width:100%;height:150px;object-fit:cover;display:block}
.card-body{padding:14px 16px 16px;display:flex;flex-direction:column;gap:8px;flex:1}
.card-top{display:flex;gap:8px;align-items:center;font-size:.75rem}
.badge{background:var(--accent);color:#fff;padding:2px 9px;border-radius:999px;font-weight:600}
.domain{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
h3{margin:0;font-size:1.05rem;line-height:1.35}
h3 a{color:inherit;text-decoration:none}
h3 a:hover{color:var(--accent);text-decoration:underline}
.summary{margin:0;color:var(--muted);font-size:.9rem;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.tags{display:flex;flex-wrap:wrap;gap:6px}
.tag{font-size:.7rem;border:1px solid var(--border);border-radius:6px;padding:1px 7px;color:var(--muted)}
.meta{margin-top:auto;padding-top:6px;display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.8rem;color:var(--muted)}
.meta a{color:var(--muted);text-decoration:none}.meta a:hover{color:var(--accent)}
.empty{text-align:center;color:var(--muted);padding:48px 0;display:none}
footer{margin-top:32px;text-align:center;color:var(--muted);font-size:.8rem}
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #6366f1;outline-offset:2px}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1><span>${esc(title)}</span></h1>
      <div class="sub"><span id="count">${items.length}</span> of ${items.length} stories · ${sources.length} source${sources.length === 1 ? '' : 's'} · updated ${esc(stamp)}</div>
    </div>
    <button class="icon-btn" id="theme" aria-label="Toggle dark mode">🌓 Theme</button>
  </header>
  ${warn}
  <div class="toolbar">
    <input id="q" type="search" placeholder="Search headlines, domains, authors…" aria-label="Search">
    <select id="sort" aria-label="Sort">
      <option value="order">Original order</option>
      <option value="points">Most points</option>
      <option value="comments">Most comments</option>
    </select>
  </div>
  <div class="chips">${chips}</div>
  <main class="grid" id="grid">${cards}
  </main>
  <p class="empty" id="empty">No stories match your filters.</p>
  <footer>Generated by newsdash · Day 11 / 30</footer>
</div>
<script>
(function(){
  var grid=document.getElementById('grid'),cards=[].slice.call(grid.children),
      q=document.getElementById('q'),sort=document.getElementById('sort'),
      count=document.getElementById('count'),empty=document.getElementById('empty'),
      chips=[].slice.call(document.querySelectorAll('.chip')),root=document.documentElement;
  var off={};
  function apply(){
    var term=q.value.trim().toLowerCase(),key=sort.value,shown=0;
    cards.sort(function(a,b){
      return key==='order'?a.dataset.order-b.dataset.order:(b.dataset[key]-a.dataset[key])||(a.dataset.order-b.dataset.order);
    }).forEach(function(c){
      var ok=!off[c.dataset.source]&&c.dataset.search.indexOf(term)!==-1;
      c.style.display=ok?'':'none';if(ok)shown++;grid.appendChild(c);
    });
    count.textContent=shown;empty.style.display=shown?'none':'block';
  }
  q.addEventListener('input',apply);sort.addEventListener('change',apply);
  chips.forEach(function(ch){ch.addEventListener('click',function(){
    var id=ch.dataset.chip;off[id]=!off[id];ch.setAttribute('aria-pressed',off[id]?'false':'true');apply();
  });});
  try{var t=localStorage.getItem('newsdash-theme');if(t)root.setAttribute('data-theme',t);}catch(e){}
  document.getElementById('theme').addEventListener('click',function(){
    var dark=root.getAttribute('data-theme')?root.getAttribute('data-theme')==='dark':matchMedia('(prefers-color-scheme: dark)').matches;
    var next=dark?'light':'dark';root.setAttribute('data-theme',next);
    try{localStorage.setItem('newsdash-theme',next);}catch(e){}
  });
})();
</script>
</body>
</html>
`;
}

module.exports = { renderDashboard, esc, safeUrl };
