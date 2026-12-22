const $ = (s) => document.querySelector(s);
const cards = new Map(); // id -> { el, chart }
let editingId = null;

// ---- theme
const root = document.documentElement;
root.dataset.theme = localStorage.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
$('#themeBtn').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  localStorage.theme = root.dataset.theme;
  cards.forEach((c) => styleChart(c.chart));
};
const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
function styleChart(chart) {
  chart.options.scales.x.grid.color = chart.options.scales.y.grid.color = css('--line');
  chart.options.scales.y.ticks.color = css('--muted');
  chart.data.datasets[0].borderColor = css('--accent');
  chart.update('none');
}

// ---- helpers
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const pct = (v) => (v == null ? '–' : `${v}%`);
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`; };
const dur = (a, b) => { const s = Math.round(((b ?? Date.now()) - a) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---- cards
function buildCard(m) {
  const root = el('article', 'card');
  const top = el('div', 'top');
  const t = el('div'); t.append(el('div', 'name'), el('div', 'url'));
  top.append(t, el('span', 'badge'));
  const stats = el('div', 'stats');
  for (const l of ['Uptime 24h', 'Uptime 7d', 'Avg response']) { const d = el('div'); d.append(el('b'), el('span', null, l)); stats.append(d); }
  const chartBox = el('div', 'chart'); const canvas = el('canvas'); chartBox.append(canvas);
  const btns = el('div', 'btns');
  const mk = (txt, cls, fn) => { const b = el('button', cls, txt); b.onclick = () => fn().catch(showError); btns.append(b); return b; };
  const pauseBtn = mk('Pause', '', () => api('POST', `/monitors/${m.id}/${cards.get(m.id).paused ? 'resume' : 'pause'}`).then(refresh));
  mk('Check now', '', () => api('POST', `/monitors/${m.id}/check`).then(refresh));
  mk('Edit', '', async () => openDialog(cards.get(m.id).data));
  mk('Delete', 'danger', async () => { if (confirm(`Delete "${cards.get(m.id).data.name}" and its history?`)) { await api('DELETE', `/monitors/${m.id}`); await refresh(); } });
  root.append(top, stats, chartBox, el('div', 'bar'), el('div', 'last'), btns);
  const chart = new Chart(canvas, {
    type: 'line',
    data: { labels: [], datasets: [{ data: [], borderWidth: 2, pointRadius: 0, tension: .3, fill: false, spanGaps: true, segment: {} }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => (c.raw == null ? 'failed' : `${c.raw} ms`) } } },
      scales: { x: { display: false, grid: {} }, y: { beginAtZero: true, grid: {}, ticks: { maxTicksLimit: 4, callback: (v) => `${v}ms` } } },
    },
  });
  styleChart(chart);
  const c = { el: root, chart, pauseBtn };
  cards.set(m.id, c);
  return c;
}

function updateCard(m) {
  const c = cards.get(m.id) || buildCard(m);
  c.data = m; c.paused = m.paused;
  const r = c.el;
  r.classList.toggle('paused', m.paused);
  r.querySelector('.name').textContent = m.name;
  r.querySelector('.url').textContent = `${m.url} · every ${m.intervalSec}s · expects ${m.expectedStatus}`;
  const badge = r.querySelector('.badge'); badge.textContent = m.status; badge.className = `badge ${m.status}`;
  const b = r.querySelectorAll('.stats b');
  b[0].textContent = pct(m.uptime24h); b[1].textContent = pct(m.uptime7d); b[2].textContent = m.avgMs == null ? '–' : `${m.avgMs} ms`;
  c.chart.data.labels = m.recent.map((x) => new Date(x.t).toLocaleTimeString());
  c.chart.data.datasets[0].data = m.recent.map((x) => (x.ok ? x.ms : null));
  c.chart.update('none');
  const bar = r.querySelector('.bar'); bar.replaceChildren(...m.recent.map((x) => { const i = el('i', x.ok ? 'ok' : 'bad'); i.title = `${new Date(x.t).toLocaleString()} – ${x.ok ? `${x.ms} ms` : x.error}`; return i; }));
  r.querySelector('.last').textContent = m.last ? `Last check ${ago(m.last.t)}${m.last.ok ? '' : ` — ${m.last.error}`}` : 'Waiting for first check…';
  c.pauseBtn.textContent = m.paused ? 'Resume' : 'Pause';
}

function renderIncidents(list) {
  const box = $('#incidents');
  if (!list.length) { box.replaceChildren(el('p', 'muted center', '🎉 No incidents recorded.')); return; }
  const table = el('table');
  const head = el('tr'); ['Monitor', 'Status', 'Started', 'Duration', 'Reason'].forEach((h) => head.append(el('th', null, h)));
  table.append(head);
  for (const i of list) {
    const tr = el('tr'); const st = el('td'); st.append(el('span', `pill ${i.end ? 'resolved' : 'open'}`, i.end ? 'resolved' : 'ongoing'));
    tr.append(el('td', null, i.monitorName), st, el('td', null, new Date(i.start).toLocaleString()), el('td', null, dur(i.start, i.end)), el('td', null, i.reason || '–'));
    table.append(tr);
  }
  box.replaceChildren(table);
}

function showError(e) { const b = $('#error'); b.textContent = e.message; b.hidden = false; setTimeout(() => (b.hidden = true), 6000); }

async function refresh() {
  try {
    const d = await api('GET', '/dashboard');
    const ids = new Set(d.monitors.map((m) => m.id));
    for (const [id, c] of cards) if (!ids.has(id)) { c.chart.destroy(); c.el.remove(); cards.delete(id); }
    d.monitors.forEach((m) => { updateCard(m); $('#cards').append(cards.get(m.id).el); });
    $('#empty').hidden = d.monitors.length > 0;
    const down = d.monitors.filter((m) => m.status === 'down').length;
    $('#summary').textContent = d.monitors.length ? `${d.monitors.length - down} up · ${down} down` : '';
    renderIncidents(d.incidents);
    $('#error').hidden = true;
  } catch (e) { showError(new Error(`Cannot reach server: ${e.message}`)); }
}

// ---- dialog
const dlg = $('#dlg'), form = $('#form');
function openDialog(m) {
  editingId = m ? m.id : null;
  $('#dlgTitle').textContent = m ? 'Edit monitor' : 'Add monitor';
  form.reset(); $('#formErr').textContent = '';
  if (m) for (const k of ['name', 'url', 'intervalSec', 'timeoutMs', 'expectedStatus']) form.elements[k].value = m[k];
  dlg.showModal();
}
$('#addBtn').onclick = () => openDialog(null);
$('#cancel').onclick = () => dlg.close();
form.onsubmit = async (ev) => {
  ev.preventDefault();
  const body = Object.fromEntries(new FormData(form));
  try {
    await (editingId ? api('PUT', `/monitors/${editingId}`, body) : api('POST', '/monitors', body));
    dlg.close(); setTimeout(refresh, 400); refresh();
  } catch (e) { $('#formErr').textContent = e.message; }
};

refresh();
setInterval(refresh, 5000);
