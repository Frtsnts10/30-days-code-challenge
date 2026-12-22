const path = require('path');

const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);

module.exports = function loadConfig(env = process.env) {
  return {
    port: num(env.PORT, 3023),
    host: env.HOST || '127.0.0.1',
    dataFile: path.resolve(env.DATA_FILE || './data/monitor.json'),
    maxHistory: Math.max(10, num(env.MAX_HISTORY, 20000)),
    maxIncidents: Math.max(10, num(env.MAX_INCIDENTS, 500)),
    minIntervalSec: Math.max(1, num(env.MIN_INTERVAL_SEC, 5)),
    allowPrivateHosts: String(env.ALLOW_PRIVATE_HOSTS ?? 'true').toLowerCase() !== 'false',
    tickMs: num(env.TICK_MS, 1000),
  };
};
