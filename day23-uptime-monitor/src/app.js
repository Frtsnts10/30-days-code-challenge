const express = require('express');
const path = require('path');
const { validateMonitor, ValidationError } = require('./validate');

function createApp(mon, cfg) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/vendor/chart.js', express.static(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist')));

  const api = express.Router();
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  const notFound = (res) => res.status(404).json({ error: 'Monitor not found.' });

  api.get('/dashboard', (req, res) => {
    const points = Math.min(Math.max(parseInt(req.query.points, 10) || 60, 1), 500);
    res.json({
      monitors: mon.d.monitors.map((m) => mon.summary(m, points)),
      incidents: [...mon.d.incidents].reverse().slice(0, 50),
    });
  });
  api.get('/monitors/:id/history', (req, res) => {
    if (!mon.find(req.params.id)) return notFound(res);
    const n = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), cfg.maxHistory);
    res.json(mon.d.checks[req.params.id].slice(-n));
  });
  api.post('/monitors', wrap(async (req, res) => {
    const m = mon.add(validateMonitor(req.body, cfg));
    mon.check(m.id); // first check right away
    res.status(201).json(m);
  }));
  api.put('/monitors/:id', wrap(async (req, res) => {
    if (!mon.find(req.params.id)) return notFound(res);
    const m = mon.update(req.params.id, validateMonitor(req.body, cfg));
    res.json(m);
  }));
  api.delete('/monitors/:id', (req, res) => (mon.remove(req.params.id) ? res.status(204).end() : notFound(res)));
  api.post('/monitors/:id/pause', (req, res) => { const m = mon.setPaused(req.params.id, true); m ? res.json(m) : notFound(res); });
  api.post('/monitors/:id/resume', (req, res) => { const m = mon.setPaused(req.params.id, false); m ? res.json(m) : notFound(res); });
  api.post('/monitors/:id/check', wrap(async (req, res) => {
    if (!mon.find(req.params.id)) return notFound(res);
    res.json((await mon.check(req.params.id)) || { busy: true });
  }));
  api.use((req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  app.use('/api', api);

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}

module.exports = createApp;
