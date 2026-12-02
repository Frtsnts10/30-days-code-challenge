'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const SUPPORTED = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);
const FORMATS = ['keep', 'jpeg', 'png', 'webp', 'avif'];
const EXT_FOR = { jpeg: '.jpg', png: '.png', webp: '.webp', avif: '.avif' };
const FORMAT_FOR_EXT = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp', '.avif': 'avif' };

function isSupported(file) {
  return SUPPORTED.has(path.extname(file).toLowerCase());
}

/**
 * Collect image files from a list of files/directories.
 * Returns { files: [{abs, rel}], skipped: [{path, reason}] } where `rel` is
 * the path relative to the input root (used to mirror folder structure).
 */
async function collectFiles(inputs, { recursive = false } = {}) {
  const files = [];
  const skipped = [];
  const seen = new Set();

  async function walk(dir, root) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      skipped.push({ path: dir, reason: `cannot read folder (${err.code || err.message})` });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (recursive && e.name !== 'node_modules' && !e.name.startsWith('.')) await walk(full, root);
      } else if (e.isFile() && isSupported(e.name)) {
        add(full, path.relative(root, full));
      }
    }
  }
  function add(abs, rel) {
    const key = path.resolve(abs);
    if (seen.has(key)) return;
    seen.add(key);
    files.push({ abs: key, rel });
  }

  for (const input of inputs) {
    let st;
    try {
      st = await fsp.stat(input);
    } catch (err) {
      skipped.push({ path: input, reason: err.code === 'ENOENT' ? 'does not exist' : `cannot access (${err.code})` });
      continue;
    }
    if (st.isDirectory()) {
      await walk(path.resolve(input), path.resolve(input));
    } else if (st.isFile()) {
      if (isSupported(input)) add(input, path.basename(input));
      else skipped.push({ path: input, reason: `unsupported type "${path.extname(input) || 'none'}" (use jpg, png, webp, avif)` });
    }
  }
  return { files, skipped };
}

/** Validate and normalise user options. Throws Error with a friendly message. */
function normaliseOptions(o = {}) {
  const opts = {
    quality: o.quality === undefined ? 80 : Number(o.quality),
    width: o.width === undefined ? undefined : Number(o.width),
    format: (o.format || 'keep').toLowerCase(),
    outDir: o.outDir || 'compressed',
    overwrite: Boolean(o.overwrite),
    dryRun: Boolean(o.dryRun),
    stripMetadata: o.stripMetadata !== false,
  };
  if (opts.format === 'jpg') opts.format = 'jpeg';
  if (!Number.isInteger(opts.quality) || opts.quality < 1 || opts.quality > 100) {
    throw new Error(`quality must be a whole number from 1 to 100 (got "${o.quality}")`);
  }
  if (opts.width !== undefined && (!Number.isInteger(opts.width) || opts.width < 1 || opts.width > 20000)) {
    throw new Error(`width must be a whole number from 1 to 20000 (got "${o.width}")`);
  }
  if (!FORMATS.includes(opts.format)) {
    throw new Error(`format must be one of: ${FORMATS.join(', ')} (got "${o.format}")`);
  }
  return opts;
}

function outputPathFor(file, opts, root) {
  const ext = path.extname(file.rel);
  const targetFormat = opts.format === 'keep' ? FORMAT_FOR_EXT[ext.toLowerCase()] : opts.format;
  const newExt = opts.overwrite && opts.format === 'keep' ? ext : EXT_FOR[targetFormat];
  const relNoExt = file.rel.slice(0, file.rel.length - ext.length);
  const base = opts.overwrite ? path.dirname(file.abs) : path.resolve(root, opts.outDir);
  const rel = opts.overwrite ? path.basename(relNoExt) : relNoExt;
  return { out: path.join(base, rel + newExt), targetFormat };
}

function encoder(pipeline, format, quality) {
  switch (format) {
    case 'jpeg': return pipeline.jpeg({ quality, mozjpeg: true });
    case 'png': return pipeline.png({ quality, compressionLevel: 9, effort: 8, palette: quality < 100 });
    case 'webp': return pipeline.webp({ quality, effort: 5 });
    case 'avif': return pipeline.avif({ quality, effort: 4 });
    default: throw new Error(`unsupported format ${format}`);
  }
}

/**
 * Compress a single file. Never throws: returns a result object
 * { status: 'ok'|'kept'|'skipped'|'error', input, output, before, after, saved, savedPct, message }
 * - 'kept': result would not be smaller, so the original is copied unchanged (not when overwriting).
 */
async function compressFile(file, optsIn, root = process.cwd()) {
  const opts = optsIn.__normalised ? optsIn : { ...normaliseOptions(optsIn), __normalised: true };
  const result = { status: 'error', input: file.abs, output: null, before: 0, after: 0, saved: 0, savedPct: 0, message: '' };
  try {
    const st = await fsp.stat(file.abs);
    result.before = st.size;
    if (st.size === 0) { result.status = 'skipped'; result.message = 'file is empty'; return result; }

    const { out, targetFormat } = outputPathFor(file, opts, root);
    result.output = out;
    if (path.resolve(out) === path.resolve(file.abs) && !opts.overwrite) {
      result.status = 'skipped'; result.message = 'output would overwrite the input (use --overwrite)'; return result;
    }

    let pipeline = sharp(file.abs, { failOn: 'error' }).rotate(); // honour EXIF orientation
    if (opts.width) pipeline = pipeline.resize({ width: opts.width, withoutEnlargement: true });
    if (!opts.stripMetadata) pipeline = pipeline.keepMetadata();
    const buffer = await encoder(pipeline, targetFormat, opts.quality).toBuffer();

    const sameFormat = FORMAT_FOR_EXT[path.extname(file.abs).toLowerCase()] === targetFormat;
    const bigger = buffer.length >= st.size && sameFormat && !opts.width;
    let finalBuffer = buffer;
    result.status = 'ok';
    if (bigger) {
      result.status = 'kept';
      result.message = 'already well compressed - original kept';
      finalBuffer = await fsp.readFile(file.abs);
    }
    result.after = finalBuffer.length;
    result.saved = result.before - result.after;
    result.savedPct = result.before > 0 ? (result.saved / result.before) * 100 : 0;

    if (!opts.dryRun) {
      if (opts.overwrite && result.status === 'kept') return result; // nothing to write
      await fsp.mkdir(path.dirname(out), { recursive: true });
      const tmp = `${out}.${process.pid}.tmp`;
      try {
        await fsp.writeFile(tmp, finalBuffer);
        await fsp.rename(tmp, out);
      } catch (err) {
        await fsp.rm(tmp, { force: true });
        throw err;
      }
      if (opts.overwrite && path.resolve(out) !== path.resolve(file.abs)) await fsp.rm(file.abs, { force: true });
    }
    return result;
  } catch (err) {
    result.status = 'error';
    result.message = friendlyError(err);
    return result;
  }
}

function friendlyError(err) {
  const m = String(err && err.message ? err.message : err);
  if (err && err.code === 'EACCES') return 'permission denied';
  if (err && err.code === 'ENOSPC') return 'no space left on device';
  if (/unsupported image format|Input file contains unsupported|corrupt|VipsJpeg|premature end|bad seek|Invalid|truncated/i.test(m)) {
    return 'file is corrupt or not a valid image';
  }
  return m.split('\n')[0];
}

/** Compress many files with limited concurrency. onResult is called as each finishes. */
async function compressAll(files, optsIn, { root = process.cwd(), concurrency = 4, onResult } = {}) {
  const opts = { ...normaliseOptions(optsIn), __normalised: true };
  const results = new Array(files.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= files.length) return;
      results[i] = await compressFile(files[i], opts, root);
      if (onResult) onResult(results[i], i);
    }
  }
  const n = Math.max(1, Math.min(concurrency, files.length));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

function summarise(results) {
  const done = results.filter((r) => r.status === 'ok' || r.status === 'kept');
  const before = done.reduce((s, r) => s + r.before, 0);
  const after = done.reduce((s, r) => s + r.after, 0);
  return {
    total: results.length,
    compressed: results.filter((r) => r.status === 'ok').length,
    kept: results.filter((r) => r.status === 'kept').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    failed: results.filter((r) => r.status === 'error').length,
    before, after, saved: before - after,
    savedPct: before > 0 ? ((before - after) / before) * 100 : 0,
  };
}

module.exports = {
  SUPPORTED, FORMATS, isSupported, collectFiles, normaliseOptions, compressFile, compressAll, summarise, outputPathFor,
  _fs: fs,
};
