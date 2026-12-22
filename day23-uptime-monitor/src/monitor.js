const crypto = require('crypto');
const { runCheck } = require('./checker');

const DAY = 86400000;

// Owns monitors, the scheduler and incident tracking.
class Monitor {
  constructor(store, cfg) {
    this.store = store; this.cfg = cfg;
    this.running = new Set(); this.lastRun = new Map(); this.timer = null;
  }

  get d() { return this.store.data; }
  find(id) { return this.d.monitors.find((m) => m.id === id); }

  start() {
    this.timer = setInterval(() => this.tick(), this.cfg.tickMs);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); }

  tick() {
    const now = Date.now();
    for (const m of this.d.monitors) {
      if (m.paused || this.running.has(m.id)) continue;
      if (now - (this.lastRun.get(m.id) ?? 0) >= m.intervalSec * 1000) this.check(m.id);
    }
  }

  add(v) {
    const m = { id: crypto.randomUUID(), ...v, paused: false, createdAt: Date.now() };
    this.d.monitors.push(m); this.d.checks[m.id] = [];
    this.store.save();
    return m;
  }

  update(id, v) {
    const m = this.find(id); if (!m) return null;
    Object.assign(m, v); this.store.save();
    this.lastRun.delete(id); // re-check soon with the new settings
    return m;
  }

  remove(id) {
    const i = this.d.monitors.findIndex((m) => m.id === id); if (i < 0) return false;
    this.d.monitors.splice(i, 1); delete this.d.checks[id];
    this.d.incidents = this.d.incidents.filter((x) => x.monitorId !== id);
    this.store.save(); return true;
  }

  setPaused(id, paused) {
    const m = this.find(id); if (!m) return null;
    m.paused = paused; this.lastRun.delete(id); this.store.save(); return m;
  }

  async check(id) {
    const m = this.find(id); if (!m || this.running.has(id)) return null;
    this.running.add(id); this.lastRun.set(id, Date.now());
    try {
      const r = await runCheck(m, this.cfg);
      if (!this.find(id)) return r; // deleted while running
      const list = this.d.checks[id] ||= [];
      const prev = list[list.length - 1];
      list.push(r);
      if (list.length > this.cfg.maxHistory) list.splice(0, list.length - this.cfg.maxHistory);
      this.trackIncident(m, prev, r);
      this.store.save();
      return r;
    } finally { this.running.delete(id); }
  }

  trackIncident(m, prev, r) {
    const open = this.d.incidents.find((x) => x.monitorId === m.id && !x.end);
    if (!r.ok && !open) {
      this.d.incidents.push({ id: crypto.randomUUID(), monitorId: m.id, monitorName: m.name, start: r.t, end: null, reason: r.error });
      if (this.d.incidents.length > this.cfg.maxIncidents) this.d.incidents.splice(0, this.d.incidents.length - this.cfg.maxIncidents);
    } else if (r.ok && open) open.end = r.t;
  }

  uptime(id, sinceMs) {
    const from = Date.now() - sinceMs;
    const c = (this.d.checks[id] || []).filter((x) => x.t >= from);
    return c.length ? Math.round((c.filter((x) => x.ok).length / c.length) * 10000) / 100 : null;
  }

  summary(m, points = 60) {
    const list = this.d.checks[m.id] || [];
    const last = list[list.length - 1] || null;
    const oks = list.slice(-100).filter((x) => x.ok);
    return {
      ...m,
      status: m.paused ? 'paused' : !last ? 'pending' : last.ok ? 'up' : 'down',
      last,
      uptime24h: this.uptime(m.id, DAY),
      uptime7d: this.uptime(m.id, 7 * DAY),
      avgMs: oks.length ? Math.round(oks.reduce((s, x) => s + x.ms, 0) / oks.length) : null,
      recent: list.slice(-points),
    };
  }
}

module.exports = Monitor;
