try { process.loadEnvFile?.(); } catch { /* no .env file, defaults apply */ }
const loadConfig = require('./config');
const Store = require('./store');
const Monitor = require('./monitor');
const createApp = require('./app');

const cfg = loadConfig();
const store = new Store(cfg.dataFile).load();
const mon = new Monitor(store, cfg);
const server = createApp(mon, cfg).listen(cfg.port, cfg.host, () => {
  console.log(`Uptime monitor running at http://${cfg.host}:${cfg.port}  (data: ${cfg.dataFile})`);
  mon.start();
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${cfg.port} is already in use. Set PORT in .env.` : e.message); process.exit(1); });

const bye = async () => { mon.stop(); await store.save(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
