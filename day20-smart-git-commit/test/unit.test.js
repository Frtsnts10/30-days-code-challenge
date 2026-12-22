'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareDiff } = require('../src/diff');
const { clean, validate } = require('../src/message');

const sec = (p, body) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n${body}\n`;

test('validate accepts good messages', () => {
  assert.equal(validate('feat(api): add login'), null);
  assert.equal(validate('fix!: drop old flag\n\nBody here.'), null);
});

test('validate rejects bad messages', () => {
  assert.match(validate('Added stuff'), /first line/);
  assert.match(validate('feat: ends with period.'), /period/);
  assert.match(validate('feat: ok\nno blank line'), /blank line/);
  assert.match(validate(`feat: ${'x'.repeat(120)}`), /max/);
  assert.match(validate(''), /empty/);
});

test('clean strips fences and quotes', () => {
  assert.equal(clean('```\nfeat: x\n```'), 'feat: x');
  assert.equal(clean('"fix: y"'), 'fix: y');
});

test('prepareDiff skips lockfiles and binaries, truncates big files', () => {
  const d = sec('src/a.js', '+a') + sec('package-lock.json', '+lock') +
    'diff --git a/i.png b/i.png\nBinary files /dev/null and b/i.png differ\n' + sec('big.txt', `+${'x'.repeat(9000)}`);
  const r = prepareDiff(d, { maxPerFile: 100 });
  assert.deepEqual(r.files, ['src/a.js', 'package-lock.json', 'i.png', 'big.txt']);
  assert.equal(r.skipped.length, 2);
  assert.ok(r.truncated);
  assert.ok(!r.text.includes('+lock'));
  assert.ok(r.text.length < 600);
});

test('prepareDiff enforces total budget', () => {
  const d = sec('a.txt', '+1234567890') + sec('b.txt', '+1234567890');
  const r = prepareDiff(d, { maxTotal: 150 });
  assert.equal(r.skipped.length, 1);
});
