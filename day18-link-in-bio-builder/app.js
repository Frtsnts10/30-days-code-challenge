(function () {
  const { THEMES, ICONS, normalizeUrl, buildPage, sanitizeState } = window.LB;
  const KEY = 'link-in-bio-builder:v1';
  const $ = (id) => document.getElementById(id);
  const DEFAULT = { name: 'Ada Lovelace', bio: 'Mathematician · writer · first programmer ✨', avatarMode: 'initials', avatarUrl: '', theme: 'aurora',
    links: [{ title: 'My website', url: 'https://example.com', icon: '🌐' }, { title: 'Say hello', url: 'hello@example.com', icon: '✉️' }] };

  let state;
  try { state = sanitizeState(JSON.parse(localStorage.getItem(KEY))); } catch (e) { state = structuredClone(DEFAULT); }

  function toast(msg, bad) {
    const t = $('toast'); t.textContent = msg; t.className = 'show' + (bad ? ' err' : '');
    clearTimeout(toast.id); toast.id = setTimeout(() => (t.className = ''), 2600);
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { toast('Could not save (storage full or blocked).', true); } };
  const preview = () => { $('preview').srcdoc = buildPage(state); };
  const changed = () => { save(); preview(); };

  function renderThemes() {
    $('themes').innerHTML = '';
    Object.entries(THEMES).forEach(([id, t]) => {
      const b = document.createElement('button');
      b.className = 'sw'; b.style.background = t.bg; b.textContent = t.name; b.dataset.theme = id;
      if (t.text !== '#fff' && t.text !== '#eaf8ff' && t.text !== '#f4f4f5') { b.style.color = t.text; b.style.textShadow = 'none'; }
      b.setAttribute('aria-pressed', state.theme === id);
      b.onclick = () => { state.theme = id; renderThemes(); changed(); };
      $('themes').appendChild(b);
    });
  }

  function validateField(input, errEl, l) {
    const r = l.url.trim() ? normalizeUrl(l.url) : { ok: true };
    input.classList.toggle('bad', !r.ok);
    errEl.textContent = r.ok ? '' : r.error;
  }

  function renderLinks() {
    const box = $('links'); box.innerHTML = '';
    $('count').textContent = `(${state.links.length}/50)`;
    state.links.forEach((l, i) => {
      const d = document.createElement('div'); d.className = 'link';
      d.innerHTML = `<div class="top"><select aria-label="Icon"></select><input class="title" maxlength="60" placeholder="Link title" aria-label="Title"></div>
        <input class="url" placeholder="example.com, https://…, email or tel:…" aria-label="URL"><p class="err"></p>
        <div class="tools"><button class="up" aria-label="Move up">↑</button><button class="dn" aria-label="Move down">↓</button><span class="sp"></span><button class="rm danger" style="margin:0">Delete</button></div>`;
      const sel = d.querySelector('select');
      ICONS.forEach((ic) => sel.add(new Option(ic, ic)));
      sel.value = l.icon;
      const title = d.querySelector('.title'), url = d.querySelector('.url'), err = d.querySelector('.err');
      title.value = l.title; url.value = l.url; validateField(url, err, l);
      sel.onchange = () => { l.icon = sel.value; changed(); };
      title.oninput = () => { l.title = title.value; changed(); };
      url.oninput = () => { l.url = url.value; validateField(url, err, l); changed(); };
      url.onblur = () => { const r = normalizeUrl(l.url); if (r.ok && r.url !== l.url) { l.url = r.url; url.value = r.url; changed(); } };
      d.querySelector('.up').onclick = () => move(i, -1);
      d.querySelector('.dn').onclick = () => move(i, 1);
      d.querySelector('.rm').onclick = () => { state.links.splice(i, 1); renderLinks(); changed(); };
      box.appendChild(d);
    });
  }
  function move(i, dir) {
    const j = i + dir; if (j < 0 || j >= state.links.length) return;
    [state.links[i], state.links[j]] = [state.links[j], state.links[i]];
    renderLinks(); changed();
  }

  function syncFields() {
    $('name').value = state.name; $('bio').value = state.bio; $('avatarMode').value = state.avatarMode; $('avatarUrl').value = state.avatarUrl;
    $('avatarUrlWrap').hidden = state.avatarMode !== 'url';
    renderThemes(); renderLinks();
  }

  $('name').oninput = (e) => { state.name = e.target.value; changed(); };
  $('bio').oninput = (e) => { state.bio = e.target.value; changed(); };
  $('avatarMode').onchange = (e) => { state.avatarMode = e.target.value; $('avatarUrlWrap').hidden = e.target.value !== 'url'; changed(); };
  $('avatarUrl').oninput = (e) => {
    state.avatarUrl = e.target.value;
    const v = e.target.value.trim(); e.target.classList.toggle('bad', !!v && !/^https?:\/\//i.test(v));
    changed();
  };
  $('addLink').onclick = () => {
    if (state.links.length >= 50) return toast('Maximum 50 links.', true);
    state.links.push({ title: '', url: '', icon: '🔗' }); renderLinks(); changed();
    const last = $('links').lastElementChild; last && last.querySelector('.title').focus();
  };
  $('reset').onclick = () => { if (confirm('Delete your profile and all links?')) { state = { name: '', bio: '', avatarMode: 'initials', avatarUrl: '', theme: 'aurora', links: [] }; syncFields(); changed(); } };

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('exportBtn').onclick = () => {
    const bad = state.links.filter((l) => !l.title.trim() || !normalizeUrl(l.url).ok);
    if (!state.links.length) return toast('Add at least one link first.', true);
    download('index.html', buildPage(state), 'text/html');
    toast(bad.length ? `Downloaded. ${bad.length} incomplete/invalid link(s) were skipped.` : 'Downloaded index.html — upload it anywhere!', !!bad.length);
  };
  $('jsonBtn').onclick = () => { download('link-in-bio.json', JSON.stringify(state, null, 2), 'application/json'); toast('Profile saved as JSON.'); };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      if (f.size > 2e6) throw new Error('File is too large.');
      state = sanitizeState(JSON.parse(await f.text())); syncFields(); changed(); toast('Profile imported.');
    } catch (err) { toast(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message, true); }
  };
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelector('.layout').dataset.show = b.dataset.tab;
  }));

  syncFields(); preview();
})();
