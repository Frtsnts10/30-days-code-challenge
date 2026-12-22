// Shared by the editor (live preview) and the export: one function builds the final standalone page.
(function (root) {
  const THEMES = {
    aurora:   { name: 'Aurora',   bg: 'linear-gradient(135deg,#0f0c29,#302b63 55%,#24243e)', text: '#fff', card: 'rgba(255,255,255,.12)', border: 'rgba(255,255,255,.25)', hover: 'rgba(255,255,255,.22)', accent: '#a78bfa', glass: 1 },
    sunset:   { name: 'Sunset',   bg: 'linear-gradient(160deg,#ff9966,#ff5e62 50%,#c04dd1)', text: '#fff', card: 'rgba(255,255,255,.2)', border: 'rgba(255,255,255,.4)', hover: 'rgba(255,255,255,.32)', accent: '#fff', glass: 1 },
    ocean:    { name: 'Ocean',    bg: 'linear-gradient(160deg,#0f2027,#203a43 50%,#2c5364)', text: '#eaf8ff', card: 'rgba(255,255,255,.1)', border: 'rgba(120,220,255,.35)', hover: 'rgba(120,220,255,.22)', accent: '#5eead4', glass: 1 },
    mint:     { name: 'Mint',     bg: 'linear-gradient(160deg,#d4fc79,#96e6a1 55%,#84fab0)', text: '#12372a', card: 'rgba(255,255,255,.55)', border: 'rgba(255,255,255,.8)', hover: 'rgba(255,255,255,.85)', accent: '#047857', glass: 1 },
    midnight: { name: 'Midnight', bg: '#0b0d12', text: '#f4f4f5', card: '#171a22', border: '#2a2f3a', hover: '#222733', accent: '#38bdf8', glass: 0 },
    paper:    { name: 'Paper',    bg: '#f6f3ee', text: '#1c1917', card: '#ffffff', border: '#e7e0d6', hover: '#fff7ed', accent: '#ea580c', glass: 0 },
  };
  const ICONS = ['🔗', '🌐', '📸', '🎵', '▶️', '🐦', '💼', '✉️', '📞', '🛒', '📝', '🎮', '💬', '⭐', '☕', '📍'];

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Returns { ok, url, error }. Bare domains get https://; only http(s), mailto, tel allowed (blocks javascript:).
  function normalizeUrl(raw) {
    let v = String(raw || '').trim();
    if (!v) return { ok: false, error: 'Please enter a URL.' };
    if (/\s/.test(v)) return { ok: false, error: 'URLs cannot contain spaces.' };
    if (/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(v)) v = 'mailto:' + v;
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
    if (/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(v)) return { ok: true, url: v };
    if (/^tel:\+?[\d\-().]{3,}$/i.test(v)) return { ok: true, url: v };
    try {
      const u = new URL(v);
      if (!/^https?:$/.test(u.protocol)) return { ok: false, error: 'Only http(s), mailto: and tel: links are allowed.' };
      if (!u.hostname.includes('.') && u.hostname !== 'localhost') return { ok: false, error: 'That does not look like a valid domain.' };
      return { ok: true, url: u.href };
    } catch (e) { return { ok: false, error: 'That does not look like a valid URL.' }; }
  }

  const initials = (n) => (String(n).trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('') || '?').toUpperCase();
  const safeImg = (u) => (/^(https?:\/\/|data:image\/)/i.test(String(u || '').trim()) ? String(u).trim() : '');

  function buildPage(state) {
    const t = THEMES[state.theme] || THEMES.aurora;
    const name = state.name || 'Your Name';
    const img = state.avatarMode === 'url' ? safeImg(state.avatarUrl) : '';
    const avatar = img
      ? `<img class="avatar" src="${esc(img)}" alt="${esc(name)}" onerror="this.outerHTML='<div class=&quot;avatar&quot;>${esc(initials(name))}</div>'">`
      : `<div class="avatar">${esc(initials(name))}</div>`;
    const links = (state.links || []).filter((l) => l.title && normalizeUrl(l.url).ok).map((l) =>
      `<a class="link" href="${esc(normalizeUrl(l.url).url)}" target="_blank" rel="noopener noreferrer"><span class="ic">${esc(l.icon || '🔗')}</span><span class="t">${esc(l.title)}</span><span class="ar">›</span></a>`).join('\n    ');
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)}</title><meta name="description" content="${esc(state.bio || name)}">
<style>
*{box-sizing:border-box;margin:0}
body{min-height:100vh;background:${t.bg};background-attachment:fixed;color:${t.text};font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;justify-content:center;padding:48px 18px}
main{width:100%;max-width:480px;text-align:center;animation:in .6s ease both}
@keyframes in{from{opacity:0;transform:translateY(14px)}}
.avatar{width:96px;height:96px;border-radius:50%;object-fit:cover;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:700;background:${t.card};border:2px solid ${t.accent};box-shadow:0 8px 30px rgba(0,0,0,.2)}
h1{font-size:1.5rem}.bio{opacity:.8;margin:6px auto 26px;max-width:36ch;white-space:pre-line}
nav{display:grid;gap:12px}
.link{display:flex;align-items:center;gap:12px;padding:15px 18px;border-radius:16px;background:${t.card};border:1px solid ${t.border};color:inherit;text-decoration:none;font-weight:600;${t.glass ? 'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);' : ''}transition:transform .15s,background .15s,box-shadow .15s}
.link:hover,.link:focus-visible{transform:translateY(-2px) scale(1.01);background:${t.hover};box-shadow:0 10px 24px rgba(0,0,0,.18);outline:none}
.link:focus-visible{box-shadow:0 0 0 3px ${t.accent}}
.ic{font-size:1.3rem}.t{flex:1;text-align:left}.ar{opacity:.5;font-size:1.4rem}
.empty{opacity:.6}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head>
<body><main>
  ${avatar}
  <h1>${esc(name)}</h1>
  ${state.bio ? `<p class="bio">${esc(state.bio)}</p>` : '<div style="height:24px"></div>'}
  <nav>
    ${links || '<p class="empty">No links yet.</p>'}
  </nav>
</main></body></html>
`;
  }

  // Validates imported JSON into a safe state; throws friendly errors.
  function sanitizeState(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('The file is not a valid profile.');
    if (o.links !== undefined && !Array.isArray(o.links)) throw new Error('"links" must be a list.');
    return {
      name: String(o.name || '').slice(0, 60), bio: String(o.bio || '').slice(0, 200),
      avatarMode: o.avatarMode === 'url' ? 'url' : 'initials', avatarUrl: String(o.avatarUrl || ''),
      theme: THEMES[o.theme] ? o.theme : 'aurora',
      links: (o.links || []).slice(0, 50).map((l) => ({ title: String((l && l.title) || '').slice(0, 60), url: String((l && l.url) || ''), icon: ICONS.includes(l && l.icon) ? l.icon : '🔗' })),
    };
  }

  const api = { THEMES, ICONS, normalizeUrl, buildPage, sanitizeState, initials };
  if (typeof module !== 'undefined') module.exports = api; else root.LB = api;
})(typeof window !== 'undefined' ? window : globalThis);
