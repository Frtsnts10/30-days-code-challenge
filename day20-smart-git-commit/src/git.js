'use strict';
const { spawnSync } = require('node:child_process');

class GitError extends Error {}

function git(args, opts = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) throw new GitError(r.error.code === 'ENOENT' ? 'git is not installed or not on PATH.' : r.error.message);
  return r;
}

function ensureRepo() {
  const r = git(['rev-parse', '--is-inside-work-tree']);
  if (r.status !== 0 || r.stdout.trim() !== 'true') throw new GitError('Not inside a git repository. Run this from your project folder.');
}

function stageTracked() {
  const r = git(['add', '-u']);
  if (r.status !== 0) throw new GitError(`git add -u failed: ${r.stderr.trim()}`);
}

function stagedDiff() {
  const r = git(['diff', '--staged', '--no-color', '--no-ext-diff']);
  if (r.status !== 0) throw new GitError(`git diff failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Commits with the message on stdin; git's own output is shown to the user. */
function commit(message) {
  const r = git(['commit', '-F', '-'], { input: `${message}\n`, stdio: ['pipe', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new GitError('git commit failed (see output above, e.g. a pre-commit hook or missing user.name/email).');
}

module.exports = { ensureRepo, stageTracked, stagedDiff, commit, GitError };
