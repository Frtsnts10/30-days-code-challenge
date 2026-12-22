'use strict';
// End-to-end: real git repo in a temp dir + local mock OpenAI-compatible server.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'src', 'cli.js');
let server, base, replies, requests, status;

test.before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      requests.push({ auth: req.headers.authorization, body: JSON.parse(body) });
      if (status !== 200) { res.statusCode = status; return res.end('{"error":"x"}'); }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: replies.shift() ?? 'chore: fallback' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/v1`;
});
test.after(() => server.close());
test.beforeEach(() => { replies = []; requests = []; status = 200; });

function repo(stage = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sgc-e2e-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  g('init', '-q'); g('config', 'user.email', 't@t.t'); g('config', 'user.name', 'T');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  g('add', '.'); g('commit', '-qm', 'init');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
  if (stage) g('add', 'a.txt');
  return { dir, g };
}

function run(dir, args, input = '', env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], {
      cwd: dir, env: { ...process.env, OPENAI_API_KEY: 'k', OPENAI_BASE_URL: base, NO_COLOR: '1', ...env },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
    p.stdin.end(input);
  });
}

test('y commits the generated message', async () => {
  const { dir, g } = repo();
  replies = ['```\nfeat(a): add second line\n```'];
  const r = await run(dir, [], 'y\n');
  assert.equal(r.code, 0, r.out);
  assert.equal(g('log', '-1', '--format=%s').trim(), 'feat(a): add second line');
  assert.equal(requests[0].auth, 'Bearer k');
  assert.match(requests[0].body.messages[1].content, /\+two/);
});

test('invalid output is retried once', async () => {
  const { dir, g } = repo();
  replies = ['Added a line', 'fix: add a line'];
  const r = await run(dir, ['--yes'], '');
  assert.equal(r.code, 0, r.out);
  assert.equal(requests.length, 2);
  assert.equal(g('log', '-1', '--format=%s').trim(), 'fix: add a line');
});

test('invalid twice fails without committing', async () => {
  const { dir, g } = repo();
  replies = ['nope', 'still nope'];
  const r = await run(dir, ['-y']);
  assert.equal(r.code, 1);
  assert.match(r.out, /valid Conventional Commit/);
  assert.equal(g('rev-list', '--count', 'HEAD').trim(), '1');
});

test('--dry-run never commits', async () => {
  const { dir, g } = repo();
  replies = ['docs: tweak'];
  const r = await run(dir, ['--dry-run']);
  assert.equal(r.code, 0);
  assert.match(r.out, /docs: tweak/);
  assert.equal(g('rev-list', '--count', 'HEAD').trim(), '1');
});

test('r regenerates, n cancels; EOF cancels', async () => {
  const { dir, g } = repo();
  replies = ['feat: one', 'feat: two'];
  const r = await run(dir, [], 'r\nn\n');
  assert.match(r.out, /feat: one[\s\S]*feat: two/);
  assert.match(requests[1].body.messages[1].content, /feat: one/);
  assert.equal(g('rev-list', '--count', 'HEAD').trim(), '1');
  replies = ['feat: x'];
  assert.match((await run(dir, [], '')).out, /Cancelled/);
});

test('e edits via $EDITOR then commits', async () => {
  const { dir, g } = repo();
  replies = ['feat: draft'];
  const ed = path.join(dir, 'ed.sh');
  fs.writeFileSync(ed, '#!/bin/sh\nprintf "fix: edited\\n" > "$1"\n', { mode: 0o755 });
  const r = await run(dir, [], 'e\ny\n', { GIT_EDITOR: ed });
  assert.equal(r.code, 0, r.out);
  assert.equal(g('log', '-1', '--format=%s').trim(), 'fix: edited');
});

test('--all stages tracked changes and --type is sent', async () => {
  const { dir, g } = repo(false);
  replies = ['chore: bump'];
  const r = await run(dir, ['--all', '--type', 'chore', '-y', '--model', 'my-model']);
  assert.equal(r.code, 0, r.out);
  assert.equal(requests[0].body.model, 'my-model');
  assert.match(requests[0].body.messages[1].content, /type must be "chore"/);
  assert.equal(g('log', '-1', '--format=%s').trim(), 'chore: bump');
});

test('friendly errors', async () => {
  const { dir } = repo();
  status = 401;
  assert.match((await run(dir, ['-y'])).out, /rejected your key/);
  status = 429;
  assert.match((await run(dir, ['-y'])).out, /Rate limit/);
  assert.match((await run(dir, ['-y'], '', { OPENAI_BASE_URL: 'http://127.0.0.1:1/v1' })).out, /Could not reach/);
  assert.match((await run(dir, ['-y'], '', { OPENAI_API_KEY: '' })).out, /OPENAI_API_KEY is not set/);
  assert.match((await run(dir, ['--type', 'bogus'])).out, /Unknown --type/);
  const clean = repo(false);
  assert.match((await run(clean.dir, [])).out, /Nothing is staged/);
  const notRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'sgc-nr-'));
  assert.match((await run(notRepo, [], '', { GIT_CEILING_DIRECTORIES: os.tmpdir() })).out, /Not inside a git repository/);
});
