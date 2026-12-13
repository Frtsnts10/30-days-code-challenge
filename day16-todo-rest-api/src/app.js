'use strict';
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const swaggerUi = require('swagger-ui-express');
const schemas = require('./schemas');
const { buildSpec } = require('./openapi');

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Parses req[part] with a Zod schema and stores the cleaned value in req.valid[part]. */
const validate = (schema, part = 'body') => (req, _res, next) => {
  const r = schema.safeParse(req[part]);
  if (!r.success) {
    const details = r.error.issues.map((i) => ({ field: i.path.join('.') || part, message: i.message }));
    return next(new HttpError(400, 'Validation failed', details));
  }
  (req.valid ||= {})[part] = r.data;
  next();
};

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const publicUser = ({ id, name, email, createdAt }) => ({ id, name, email, createdAt });

function createApp(store, config) {
  const app = express();
  app.disable('x-powered-by');
  // Swagger UI needs inline scripts/styles, so CSP is relaxed only for /api-docs.
  const secureHeaders = helmet();
  app.use((req, res, next) => (req.path.startsWith('/api-docs') ? next() : secureHeaders(req, res, next)));
  app.use(express.json({ limit: '50kb' }));

  if (config.rateLimit > 0) {
    app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: config.rateLimit, standardHeaders: true, legacyHeaders: false,
      message: { error: 'Too many requests, please try again later.' } }));
  }

  const sign = (user) => jwt.sign({ sub: user.id }, config.jwtSecret, { expiresIn: config.jwtExpiresIn, algorithm: 'HS256' });
  // Compared against when the email is unknown, so login timing does not reveal which emails exist.
  const dummyHash = bcrypt.hashSync('not-a-real-password', 10);

  const auth = wrap(async (req, _res, next) => {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Missing bearer token');
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch (e) {
      throw new HttpError(401, e.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token');
    }
    const user = await store.findUserById(payload.sub);
    if (!user) throw new HttpError(401, 'User no longer exists');
    req.user = user;
    next();
  });

  app.get('/', (_req, res) => res.json({ name: 'Todo List REST API', docs: '/api-docs', health: '/health' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok', uptime: Math.round(process.uptime()) }));
  app.get('/openapi.json', (_req, res) => res.json(buildSpec()));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(buildSpec(), { customSiteTitle: 'Todo API docs' }));

  // ---- Auth ----
  app.post('/api/auth/register', validate(schemas.register), wrap(async (req, res) => {
    const { name, email, password } = req.valid.body;
    try {
      const user = await store.createUser({ name, email, passwordHash: await bcrypt.hash(password, 10) });
      res.status(201).json({ user: publicUser(user), token: sign(user) });
    } catch (e) {
      if (e.code === 'DUPLICATE') throw new HttpError(409, 'Email is already registered');
      throw e;
    }
  }));

  app.post('/api/auth/login', validate(schemas.login), wrap(async (req, res) => {
    const { email, password } = req.valid.body;
    const user = await store.findUserByEmail(email);
    const ok = await bcrypt.compare(password, user ? user.passwordHash : dummyHash);
    if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
    res.json({ user: publicUser(user), token: sign(user) });
  }));

  app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  // ---- Todos ----
  const todos = express.Router();
  todos.use(auth);

  todos.get('/stats', wrap(async (req, res) => res.json(await store.stats(req.user.id))));

  todos.get('/', validate(schemas.listQuery, 'query'), wrap(async (req, res) => {
    const query = req.valid.query;
    const { items, total } = await store.listTodos(req.user.id, query);
    res.json({ items, page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) });
  }));

  todos.post('/', validate(schemas.createTodo), wrap(async (req, res) => {
    res.status(201).json(await store.createTodo(req.user.id, req.valid.body));
  }));

  const found = (t) => {
    if (!t) throw new HttpError(404, 'Todo not found');
    return t;
  };
  todos.get('/:id', wrap(async (req, res) => res.json(found(await store.getTodo(req.user.id, req.params.id)))));
  todos.patch('/:id', validate(schemas.updateTodo), wrap(async (req, res) =>
    res.json(found(await store.updateTodo(req.user.id, req.params.id, req.valid.body)))));
  todos.delete('/:id', wrap(async (req, res) => {
    if (!(await store.deleteTodo(req.user.id, req.params.id))) throw new HttpError(404, 'Todo not found');
    res.status(204).end();
  }));
  app.use('/api/todos', todos);

  app.use((req, _res, next) => next(new HttpError(404, `Route not found: ${req.method} ${req.path}`)));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.details && { details: err.details }) });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}

module.exports = { createApp };
