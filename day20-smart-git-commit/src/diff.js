'use strict';
// Splits a unified diff per file, drops lockfiles/binaries and truncates to a size budget.

const LOCKFILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'npm-shrinkwrap.json', 'composer.lock',
  'Gemfile.lock', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock', 'go.sum', 'bun.lockb', 'pubspec.lock',
]);
const MAX_PER_FILE = 4000;
const MAX_TOTAL = 24000;

function splitFiles(diff) {
  return diff.split(/^(?=diff --git )/m).filter((s) => s.startsWith('diff --git '));
}

function pathOf(section) {
  const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(section);
  return m ? m[2] : 'unknown';
}

function isBinary(section) {
  return /^Binary files .* differ$/m.test(section) || /^GIT binary patch/m.test(section);
}

function isLockfile(path) {
  return LOCKFILES.has(path.split('/').pop()) || /\.min\.(js|css)$/.test(path);
}

/** @returns {{text: string, files: string[], skipped: string[], truncated: boolean}} */
function prepareDiff(diff, { maxPerFile = MAX_PER_FILE, maxTotal = MAX_TOTAL } = {}) {
  const files = [];
  const skipped = [];
  let truncated = false;
  let total = 0;
  const parts = [];
  for (const section of splitFiles(diff)) {
    const path = pathOf(section);
    files.push(path);
    if (isLockfile(path)) { skipped.push(`${path} (lockfile/generated)`); continue; }
    if (isBinary(section)) { skipped.push(`${path} (binary)`); continue; }
    let body = section;
    if (body.length > maxPerFile) {
      body = `${body.slice(0, maxPerFile)}\n... [file diff truncated, ${body.length - maxPerFile} more chars]\n`;
      truncated = true;
    }
    if (total + body.length > maxTotal) {
      skipped.push(`${path} (over size budget)`);
      truncated = true;
      continue;
    }
    total += body.length;
    parts.push(body);
  }
  return { text: parts.join('\n'), files, skipped, truncated };
}

module.exports = { prepareDiff };
