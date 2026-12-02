'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');
const { collectFiles, normaliseOptions, compressFile, compressAll, summarise } = require('../src/compress');
const { humanSize, percentSaved } = require('../src/format');

const CLI = path.join(__dirname, '..', 'bin', 'imgsqueeze.js');
let tmp;

async function noisy(file, w = 800, h = 600, fmt = 'jpeg', quality = 100) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7 + ((i / 3) | 0) * 13 + (i % 251)) & 255;
  await sharp(raw, { raw: { width: w, height: h, channels: 3 } })[fmt]({ quality }).toFile(file);
}

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'imgsq-'));
  fs.mkdirSync(path.join(tmp, 'photos', 'nested'), { recursive: true });
  await noisy(path.join(tmp, 'photos', 'a.jpg'));
  await noisy(path.join(tmp, 'photos', 'nested', 'b.png'), 400, 300, 'png');
  fs.writeFileSync(path.join(tmp, 'photos', 'notes.txt'), 'hi');
  fs.writeFileSync(path.join(tmp, 'photos', 'broken.jpg'), 'this is not an image');
  fs.writeFileSync(path.join(tmp, 'photos', 'empty.png'), '');
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('humanSize and percentSaved', () => {
  assert.equal(humanSize(0), '0 B');
  assert.equal(humanSize(1536), '1.5 KB');
  assert.equal(humanSize(5 * 1024 * 1024), '5.0 MB');
  assert.equal(percentSaved(200, 50), 75);
  assert.equal(percentSaved(0, 0), 0);
});

test('normaliseOptions validates input', () => {
  assert.equal(normaliseOptions({}).quality, 80);
  assert.equal(normaliseOptions({ format: 'JPG' }).format, 'jpeg');
  assert.throws(() => normaliseOptions({ quality: '0' }), /quality/);
  assert.throws(() => normaliseOptions({ quality: 'abc' }), /quality/);
  assert.throws(() => normaliseOptions({ width: '-5' }), /width/);
  assert.throws(() => normaliseOptions({ format: 'bmp' }), /format/);
});

test('collectFiles: non-recursive, recursive, missing and unsupported', async () => {
  const dir = path.join(tmp, 'photos');
  const flat = await collectFiles([dir]);
  assert.deepEqual(flat.files.map((f) => f.rel).sort(), ['a.jpg', 'broken.jpg', 'empty.png']);
  const rec = await collectFiles([dir], { recursive: true });
  assert.ok(rec.files.some((f) => f.rel === path.join('nested', 'b.png')));
  const odd = await collectFiles([path.join(tmp, 'nope.jpg'), path.join(dir, 'notes.txt'), path.join(dir, 'a.jpg'), path.join(dir, 'a.jpg')]);
  assert.equal(odd.files.length, 1, 'duplicates removed');
  assert.equal(odd.skipped.length, 2);
});

test('compresses a JPEG and reports savings', async () => {
  const [file] = (await collectFiles([path.join(tmp, 'photos', 'a.jpg')])).files;
  const r = await compressFile(file, { quality: 50, outDir: path.join(tmp, 'out1') }, tmp);
  assert.equal(r.status, 'ok');
  assert.ok(r.after < r.before);
  assert.ok(r.savedPct > 0);
  assert.equal(fs.statSync(r.output).size, r.after);
  assert.equal((await sharp(r.output).metadata()).format, 'jpeg');
});

test('resizes with --width and never enlarges', async () => {
  const [file] = (await collectFiles([path.join(tmp, 'photos', 'a.jpg')])).files;
  const r = await compressFile(file, { width: 200, outDir: path.join(tmp, 'out2') }, tmp);
  assert.equal((await sharp(r.output).metadata()).width, 200);
  const r2 = await compressFile(file, { width: 5000, outDir: path.join(tmp, 'out3') }, tmp);
  assert.equal((await sharp(r2.output).metadata()).width, 800);
});

test('converts format and changes extension', async () => {
  const [file] = (await collectFiles([path.join(tmp, 'photos', 'a.jpg')])).files;
  const r = await compressFile(file, { format: 'webp', outDir: path.join(tmp, 'out4') }, tmp);
  assert.ok(r.output.endsWith('a.webp'));
  assert.equal((await sharp(r.output).metadata()).format, 'webp');
});

test('keeps the original when it is already smaller', async () => {
  const small = path.join(tmp, 'tiny.jpg');
  await noisy(small, 64, 64, 'jpeg', 20);
  const r = await compressFile({ abs: small, rel: 'tiny.jpg' }, { quality: 95, outDir: path.join(tmp, 'out5') }, tmp);
  assert.equal(r.status, 'kept');
  assert.equal(r.saved, 0);
  assert.equal(fs.statSync(r.output).size, fs.statSync(small).size);
});

test('corrupt and empty files do not crash', async () => {
  const dir = path.join(tmp, 'photos');
  const files = [
    { abs: path.join(dir, 'broken.jpg'), rel: 'broken.jpg' },
    { abs: path.join(dir, 'empty.png'), rel: 'empty.png' },
    { abs: path.join(dir, 'missing.jpg'), rel: 'missing.jpg' },
  ];
  const res = await compressAll(files, { outDir: path.join(tmp, 'out6') }, { root: tmp });
  assert.deepEqual(res.map((r) => r.status), ['error', 'skipped', 'error']);
  assert.match(res[0].message, /corrupt|not a valid/);
});

test('dry run writes nothing', async () => {
  const [file] = (await collectFiles([path.join(tmp, 'photos', 'a.jpg')])).files;
  const out = path.join(tmp, 'out7');
  const r = await compressFile(file, { quality: 40, dryRun: true, outDir: out }, tmp);
  assert.equal(r.status, 'ok');
  assert.equal(fs.existsSync(out), false);
});

test('overwrite replaces the original in place', async () => {
  const f = path.join(tmp, 'over.jpg');
  await noisy(f);
  const before = fs.statSync(f).size;
  const r = await compressFile({ abs: f, rel: 'over.jpg' }, { quality: 40, overwrite: true }, tmp);
  assert.equal(r.status, 'ok');
  assert.ok(fs.statSync(f).size < before);
  assert.equal(fs.readdirSync(tmp).filter((n) => n.endsWith('.tmp')).length, 0);
});

test('summarise totals', () => {
  const s = summarise([
    { status: 'ok', before: 100, after: 40 }, { status: 'kept', before: 50, after: 50 },
    { status: 'error', before: 0, after: 0 }, { status: 'skipped', before: 0, after: 0 },
  ]);
  assert.equal(s.before, 150); assert.equal(s.after, 90); assert.equal(s.failed, 1);
  assert.equal(Math.round(s.savedPct), 40);
});

test('CLI: recursive run, JSON output, mirrored folders', () => {
  const out = path.join(tmp, 'cli-out');
  const p = spawnSync('node', [CLI, path.join(tmp, 'photos'), '-r', '-q', '60', '-o', out, '--json'], { encoding: 'utf8' });
  const data = JSON.parse(p.stdout);
  assert.equal(p.status, 1, 'exit 1 because broken.jpg failed');
  assert.equal(data.summary.failed, 1);
  assert.ok(fs.existsSync(path.join(out, 'nested', 'b.png')));
  assert.ok(data.summary.savedPct > 0);
});

test('CLI: table output and exit codes', () => {
  const ok = spawnSync('node', [CLI, path.join(tmp, 'photos', 'a.jpg'), '-o', path.join(tmp, 'cli2'), '--no-color'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /BEFORE/);
  assert.match(ok.stdout, /Total/);
  assert.match(ok.stdout, /\d+\.\d%/);
  assert.equal(spawnSync('node', [CLI], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync('node', [CLI, 'x.jpg', '-q', '500'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync('node', [CLI, '--bogus'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync('node', [CLI, path.join(tmp, 'nope')], { encoding: 'utf8' }).status, 1);
  assert.equal(spawnSync('node', [CLI, '--help'], { encoding: 'utf8' }).status, 0);
});
