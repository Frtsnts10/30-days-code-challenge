const { createApp } = Vue;

createApp({
  data: () => ({
    db: Number(localStorage.getItem('db') || 0), info: {}, keys: [], cursor: '0', pattern: '*',
    loading: false, sel: null, tab: 'view', draft: {}, sidebar: false,
    ttlDialog: false, ttlInput: '', flushDialog: false, flushInput: '',
    toast: { msg: '', kind: 'ok' }, theme: localStorage.getItem('theme') ||
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  }),
  computed: {
    hitRate() {
      const h = +this.info.hits, m = +this.info.misses;
      return h + m ? (100 * h / (h + m)).toFixed(1) + ' %' : 'n/a';
    },
  },
  mounted() { this.applyTheme(); this.refresh().then(() => this.loadKeys(true)); },
  methods: {
    async api(method, path, body) {
      let res;
      try {
        res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
      } catch (e) { throw new Error('Cannot reach the dashboard server.'); }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      return data;
    },
    say(msg, kind = 'ok') {
      this.toast = { msg, kind };
      clearTimeout(this._t); this._t = setTimeout(() => (this.toast.msg = ''), 4000);
    },
    async guard(fn) { try { return await fn(); } catch (e) { this.say(e.message, 'err'); } },
    toggleTheme() { this.theme = this.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('theme', this.theme); this.applyTheme(); },
    applyTheme() { document.documentElement.dataset.theme = this.theme; },
    keyspaceCount(n) { const v = (this.info.keyspace || {})['db' + n]; const m = v && /keys=(\d+)/.exec(v); return m ? ` (${m[1]})` : ''; },
    fmtTTL(s) {
      if (s < 60) return s + 's';
      if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
      if (s < 86400) return Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm';
      return Math.floor(s / 86400) + 'd ' + Math.floor(s % 86400 / 3600) + 'h';
    },
    fmtUptime(s) { return s ? this.fmtTTL(+s) : ''; },
    refresh() { return this.guard(async () => { this.info = await this.api('GET', `/api/info?db=${this.db}`); }); },
    switchDb() { localStorage.setItem('db', this.db); this.sel = null; this.tab = 'view'; this.refresh(); this.loadKeys(true); },
    loadKeys(reset) {
      return this.guard(async () => {
        this.loading = true;
        try {
          const cur = reset ? '0' : this.cursor;
          const q = new URLSearchParams({ db: this.db, pattern: this.pattern || '*', cursor: cur, count: 50 });
          const r = await this.api('GET', '/api/keys?' + q);
          const have = new Set(reset ? [] : this.keys.map(k => k.key));
          this.keys = (reset ? [] : this.keys).concat(r.keys.filter(k => !have.has(k.key)));
          this.cursor = r.cursor; this.info.dbSize = r.dbSize;
        } finally { this.loading = false; }
      });
    },
    openKey(key) {
      return this.guard(async () => {
        this.sel = await this.api('GET', `/api/key?db=${this.db}&key=${encodeURIComponent(key)}`);
        this.tab = 'view'; this.sidebar = false;
      });
    },
    openNew() { this.draft = { isNew: true, key: '', type: 'string', ttl: '', str: '', rows: [] }; this.tab = 'edit'; this.sidebar = false; },
    resetValue() { this.draft.rows = this.draft.type === 'string' ? [] : [this.draft.type === 'hash' ? { a: '', b: '' } : this.draft.type === 'zset' ? { a: '', b: '0' } : { a: '' }]; },
    openEdit() {
      const s = this.sel, d = { isNew: false, key: s.key, type: s.type, ttl: s.ttl > 0 ? s.ttl : '', str: '', rows: [], truncated: s.truncated };
      if (s.type === 'string') d.str = s.value;
      else if (s.type === 'hash') d.rows = Object.entries(s.value).map(([a, b]) => ({ a, b }));
      else if (s.type === 'zset') d.rows = s.value.map(z => ({ a: z.member, b: String(z.score) }));
      else d.rows = s.value.map(a => ({ a }));
      this.draft = d; this.tab = 'edit';
    },
    cancelEdit() { this.tab = 'view'; },
    save() {
      return this.guard(async () => {
        const d = this.draft; let value;
        if (d.type === 'string') value = d.str;
        else if (d.type === 'hash') {
          value = {};
          for (const r of d.rows.filter(r => r.a !== '' || r.b !== '')) {
            if (r.a === '') throw new Error('Every hash entry needs a field name.');
            value[r.a] = r.b;
          }
        } else if (d.type === 'zset') {
          value = d.rows.filter(r => r.a !== '').map(r => {
            const score = parseFloat(r.b);
            if (Number.isNaN(score)) throw new Error(`Score for "${r.a}" is not a number.`);
            return { member: r.a, score };
          });
        } else value = d.rows.map(r => r.a).filter(a => a !== '');
        const ttl = d.ttl === '' || d.ttl == null ? 0 : parseInt(d.ttl, 10);
        if (ttl < 0 || Number.isNaN(ttl)) throw new Error('TTL must be a positive number of seconds.');
        await this.api('PUT', '/api/key', { db: this.db, key: d.key, type: d.type, ttl, value, create: d.isNew });
        this.say('Saved ' + d.key);
        await this.openKey(d.key); await this.loadKeys(true); this.refresh();
      });
    },
    del() {
      if (!confirm(`Delete key "${this.sel.key}"?`)) return;
      return this.guard(async () => {
        await this.api('DELETE', `/api/key?db=${this.db}&key=${encodeURIComponent(this.sel.key)}`);
        this.say('Deleted ' + this.sel.key); this.sel = null;
        await this.loadKeys(true); this.refresh();
      });
    },
    saveTTL() {
      return this.guard(async () => {
        const ttl = this.ttlInput === '' ? 0 : parseInt(this.ttlInput, 10);
        if (ttl < 0 || Number.isNaN(ttl)) throw new Error('TTL must be a positive number of seconds.');
        await this.api('PUT', '/api/ttl', { db: this.db, key: this.sel.key, ttl });
        this.ttlDialog = false; this.say(ttl ? `TTL set to ${ttl}s` : 'Expiry removed');
        await this.openKey(this.sel.key); this.loadKeys(true);
      });
    },
    askFlush() { this.flushInput = ''; this.flushDialog = true; },
    doFlush() {
      return this.guard(async () => {
        await this.api('POST', '/api/flush', { db: this.db, confirm: this.flushInput });
        this.flushDialog = false; this.sel = null; this.tab = 'view';
        this.say(`Database ${this.db} flushed`); await this.loadKeys(true); this.refresh();
      });
    },
  },
}).mount('#app');
