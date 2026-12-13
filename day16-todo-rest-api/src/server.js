'use strict';
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { createMemoryStore } = require('./store/memory');

try { process.loadEnvFile(); } catch { /* no .env file: use real environment */ }

const c = { red: (s) => `\x1b[31m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m` };

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (!e.isConfigError) throw e;
    console.error(c.red('Configuration error:\n') + e.message);
    process.exit(1);
  }

  const store = config.store === 'memory' ? createMemoryStore() : require('./store/mongo').createMongoStore(config.mongoUri);
  try {
    await store.connect();
  } catch (e) {
    console.error(c.red(`Could not connect to MongoDB: ${e.message}`));
    console.error(c.dim('Check MONGODB_URI and that MongoDB is running (e.g. `docker compose up -d`), or use STORE=memory.'));
    process.exit(1);
  }
  if (config.store === 'memory') console.log(c.yellow('! STORE=memory: data is lost when the server stops.'));

  const server = createApp(store, config).listen(config.port, () => {
    console.log(c.green(`✔ Todo API listening on http://localhost:${config.port}`));
    console.log(c.dim(`  Swagger UI: http://localhost:${config.port}/api-docs`));
  });
  server.on('error', (e) => {
    console.error(c.red(e.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Set PORT to another value.` : e.message));
    process.exit(1);
  });

  const stop = () => server.close(() => store.close().finally(() => process.exit(0)));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main();
