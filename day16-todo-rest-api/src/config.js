'use strict';

/** Reads configuration from environment variables and fails early with friendly messages. */
function loadConfig(env = process.env) {
  const errors = [];
  const secret = env.JWT_SECRET || '';
  if (secret.length < 16) errors.push('JWT_SECRET must be set and at least 16 characters long (see .env.example).');

  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push(`PORT must be 1-65535, got "${env.PORT}".`);

  const store = (env.STORE || 'mongo').toLowerCase();
  if (!['mongo', 'memory'].includes(store)) errors.push('STORE must be "mongo" or "memory".');
  if (store === 'mongo' && !env.MONGODB_URI) errors.push('MONGODB_URI is required when STORE=mongo (or run with STORE=memory for a demo).');

  if (errors.length) {
    const err = new Error(errors.map((e) => `  - ${e}`).join('\n'));
    err.isConfigError = true;
    throw err;
  }
  return {
    port,
    store,
    mongoUri: env.MONGODB_URI,
    jwtSecret: secret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '1h',
    rateLimit: env.RATE_LIMIT_DISABLED === '1' ? 0 : Number(env.RATE_LIMIT_MAX || 100),
  };
}

module.exports = { loadConfig };
