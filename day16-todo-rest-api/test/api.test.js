'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createMemoryStore } = require('../src/store/memory');
const { loadConfig } = require('../src/config');

let server, base;
const config = { jwtSecret: 'test-secret-0123456789', jwtExpiresIn: '1h', rateLimit: 0 };

before(async () => {
  server = createApp(createMemoryStore(), config).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(method, path, { body, token, raw } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(raw === undefined && body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}
const register = async (email, name = 'Tester') =>
  (await call('POST', '/api/auth/register', { body: { name, email, password: 'password123' } })).body.token;

test('register, duplicate email, login, me', async () => {
  const r = await call('POST', '/api/auth/register', { body: { name: 'Ada', email: 'Ada@Example.com', password: 'password123' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.email, 'ada@example.com');
  assert.equal(r.body.user.passwordHash, undefined);
  assert.equal((await call('POST', '/api/auth/register', { body: { name: 'A', email: 'ada@example.com', password: 'password123' } })).status, 409);

  const l = await call('POST', '/api/auth/login', { body: { email: 'ada@example.com', password: 'password123' } });
  assert.equal(l.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: l.body.token })).body.user.name, 'Ada');
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'ada@example.com', password: 'wrong-password' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: 'password123' } })).status, 401);
});

test('validation errors are structured', async () => {
  const r = await call('POST', '/api/auth/register', { body: { name: '', email: 'nope', password: 'short' } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.details.map((d) => d.field).sort(), ['email', 'name', 'password']);
  assert.equal((await call('POST', '/api/auth/register', { body: { name: 'x', email: 'x@y.com', password: 'password123', admin: true } })).status, 400);
  assert.equal((await call('POST', '/api/auth/login', { raw: '{bad json', body: undefined })).status, 400);
});

test('auth is required and tokens are verified', async () => {
  assert.equal((await call('GET', '/api/todos')).status, 401);
  assert.equal((await call('GET', '/api/todos', { token: 'garbage' })).status, 401);
  const jwt = require('jsonwebtoken');
  const expired = jwt.sign({ sub: 'x' }, config.jwtSecret, { expiresIn: -10 });
  const r = await call('GET', '/api/todos', { token: expired });
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'Token expired');
});

test('todo CRUD with defaults, update and delete', async () => {
  const token = await register('crud@example.com');
  const c = await call('POST', '/api/todos', { token, body: { title: '  Buy milk ' } });
  assert.equal(c.status, 201);
  assert.deepEqual([c.body.title, c.body.completed, c.body.priority, c.body.dueDate, c.body.tags], ['Buy milk', false, 'medium', null, []]);

  const id = c.body.id;
  const u = await call('PATCH', `/api/todos/${id}`, { token, body: { completed: true, priority: 'high', dueDate: '2030-01-01T00:00:00Z' } });
  assert.equal(u.status, 200);
  assert.equal(u.body.completed, true);
  assert.equal(u.body.priority, 'high');
  assert.equal((await call('PATCH', `/api/todos/${id}`, { token, body: {} })).status, 400);
  assert.equal((await call('PATCH', `/api/todos/${id}`, { token, body: { priority: 'urgent' } })).status, 400);
  assert.equal((await call('POST', '/api/todos', { token, body: { title: '' } })).status, 400);
  assert.equal((await call('POST', '/api/todos', { token, body: { title: 'x', dueDate: 'tomorrow' } })).status, 400);

  assert.equal((await call('GET', `/api/todos/${id}`, { token })).body.title, 'Buy milk');
  assert.equal((await call('DELETE', `/api/todos/${id}`, { token })).status, 204);
  assert.equal((await call('GET', `/api/todos/${id}`, { token })).status, 404);
  assert.equal((await call('DELETE', `/api/todos/${id}`, { token })).status, 404);
});

test('users cannot see or change each other\'s todos', async () => {
  const a = await register('a@example.com');
  const b = await register('b@example.com');
  const { body } = await call('POST', '/api/todos', { token: a, body: { title: 'secret' } });
  assert.equal((await call('GET', `/api/todos/${body.id}`, { token: b })).status, 404);
  assert.equal((await call('PATCH', `/api/todos/${body.id}`, { token: b, body: { title: 'hacked' } })).status, 404);
  assert.equal((await call('DELETE', `/api/todos/${body.id}`, { token: b })).status, 404);
  assert.equal((await call('GET', '/api/todos', { token: b })).body.total, 0);
  assert.equal((await call('GET', `/api/todos/${body.id}`, { token: a })).body.title, 'secret');
});

test('list: filters, search, sorting and pagination', async () => {
  const token = await register('list@example.com');
  const mk = (b) => call('POST', '/api/todos', { token, body: b });
  await mk({ title: 'Alpha', priority: 'high', tags: ['work'] });
  await mk({ title: 'Bravo', description: 'Has the word MILK inside', completed: true, dueDate: '2030-05-01T00:00:00Z' });
  await mk({ title: 'Charlie', priority: 'high', dueDate: '2030-01-01T00:00:00Z', tags: ['work', 'home'] });

  const titles = async (q) => (await call('GET', `/api/todos?${q}`, { token })).body.items.map((t) => t.title);
  assert.deepEqual(await titles('priority=high&sortBy=title&order=asc'), ['Alpha', 'Charlie']);
  assert.deepEqual(await titles('completed=true'), ['Bravo']);
  assert.deepEqual(await titles('tag=home'), ['Charlie']);
  assert.deepEqual(await titles('q=milk'), ['Bravo']);
  assert.deepEqual(await titles('sortBy=dueDate&order=asc'), ['Charlie', 'Bravo', 'Alpha']);
  assert.deepEqual(await titles('sortBy=title&order=desc'), ['Charlie', 'Bravo', 'Alpha']);

  const p = await call('GET', '/api/todos?sortBy=title&order=asc&limit=2&page=2', { token });
  assert.deepEqual([p.body.items.map((t) => t.title), p.body.total, p.body.totalPages], [['Charlie'], 3, 2]);
  assert.equal((await call('GET', '/api/todos?limit=1000', { token })).status, 400);
  assert.equal((await call('GET', '/api/todos?completed=maybe', { token })).status, 400);
});

test('stats counts overdue only for open todos', async () => {
  const token = await register('stats@example.com');
  const mk = (b) => call('POST', '/api/todos', { token, body: b });
  await mk({ title: 'late', dueDate: '2000-01-01T00:00:00Z' });
  await mk({ title: 'late but done', dueDate: '2000-01-01T00:00:00Z', completed: true });
  await mk({ title: 'future', dueDate: '2999-01-01T00:00:00Z' });
  assert.deepEqual((await call('GET', '/api/todos/stats', { token })).body, { total: 3, completed: 1, pending: 2, overdue: 1 });
});

test('docs, health and unknown routes', async () => {
  assert.equal((await call('GET', '/health')).body.status, 'ok');
  const spec = (await call('GET', '/openapi.json')).body;
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(spec.paths['/api/todos/{id}'].patch);
  assert.match((await call('GET', '/api-docs/')).body, /swagger-ui/i);
  assert.equal((await call('GET', '/nope')).status, 404);
});

test('config validation', () => {
  assert.throws(() => loadConfig({}), /JWT_SECRET/);
  assert.throws(() => loadConfig({ JWT_SECRET: 'x'.repeat(20), STORE: 'mongo' }), /MONGODB_URI/);
  assert.throws(() => loadConfig({ JWT_SECRET: 'x'.repeat(20), STORE: 'memory', PORT: 'abc' }), /PORT/);
  assert.equal(loadConfig({ JWT_SECRET: 'x'.repeat(20), STORE: 'memory' }).port, 3000);
});
