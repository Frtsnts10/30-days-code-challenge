#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const git = require('./git');
const { prepareDiff } = require('./diff');
const { generateMessage, config } = require('./ai');
const { TYPES, clean, validate } = require('./message');

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = c(31), green = c(32), yellow = c(33), cyan = c(36), bold = c(1), dim = c(2);

const HELP = `${bold('sgc')} - AI-written Conventional Commit messages from your staged diff

Usage: sgc [options]

  -a, --all          stage tracked changes first (git add -u)
  -n, --dry-run      print the message, do not commit
  -y, --yes          commit without asking for confirmation
  -m, --model <id>   model to use (default: $OPENAI_MODEL or gpt-4o-mini)
  -t, --type <type>  force the commit type (${TYPES.join('|')})
  -h, --help         show this help

Env: OPENAI_API_KEY (required), OPENAI_BASE_URL, OPENAI_MODEL (a .env file in the current folder is read too)`;

function fail(msg) {
  console.error(`${red('✖')} ${msg}`);
  process.exit(1);
}

function show(msg) {
  const [subject, ...rest] = msg.split('\n');
  console.log(`\n  ${bold(green(subject))}`);
  for (const l of rest) console.log(`  ${l}`);
  console.log();
}

function editMessage(msg) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sgc-')), 'COMMIT_MSG');
  fs.writeFileSync(file, `${msg}\n`);
  const editor = process.env.GIT_EDITOR || process.env.VISUAL || process.env.EDITOR || 'vi';
  const r = spawnSync(`${editor} "${file}"`, { shell: true, stdio: 'inherit' });
  const edited = r.status === 0 ? clean(fs.readFileSync(file, 'utf8')) : null;
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  if (edited === null) throw new Error(`Editor "${editor}" exited with an error.`);
  return edited;
}

async function main() {
  let opts;
  try {
    ({ values: opts } = parseArgs({
      options: {
        all: { type: 'boolean', short: 'a' }, 'dry-run': { type: 'boolean', short: 'n' },
        yes: { type: 'boolean', short: 'y' }, model: { type: 'string', short: 'm' },
        type: { type: 'string', short: 't' }, help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (e) {
    fail(`${e.message}\n  Run ${cyan('sgc --help')} for usage.`);
  }
  if (opts.help) return console.log(HELP);
  if (opts.type && !TYPES.includes(opts.type)) fail(`Unknown --type "${opts.type}". Use one of: ${TYPES.join(', ')}`);
  if (opts.model !== undefined && !opts.model.trim()) fail('--model needs a non-empty value.');

  try { process.loadEnvFile(); } catch { /* no .env: fine */ }
  git.ensureRepo();
  if (opts.all) git.stageTracked();
  const diff = git.stagedDiff();
  if (!diff.trim()) fail(`Nothing is staged. Run ${cyan('git add <files>')} or use ${cyan('sgc --all')}.`);

  const cfg = config();
  if (opts.model) cfg.model = opts.model.trim();
  const prepared = prepareDiff(diff);
  console.log(dim(`${prepared.files.length} file(s) staged, model ${cfg.model}`));
  for (const s of prepared.skipped) console.log(yellow(`  skipped: ${s}`));
  if (prepared.truncated) console.log(yellow('  large diff truncated before sending'));

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (q) => {
    process.stdout.write(q);
    const { value, done } = await lines.next();
    return done ? 'n' : value.trim().toLowerCase();
  };

  try {
    let avoid;
    for (;;) {
      process.stdout.write(dim('Generating commit message... '));
      let msg = await generateMessage({ cfg, ...prepared, typeHint: opts.type, avoid });
      console.log(green('done'));
      show(msg);
      if (opts['dry-run']) return console.log(dim('Dry run: nothing committed.'));
      if (opts.yes) { git.commit(msg); return console.log(green('✔ Committed.')); }

      for (;;) {
        const a = await ask(`Commit? [${green('y')}]es / [${cyan('e')}]dit / [${yellow('r')}]egenerate / [${red('n')}] cancel: `);
        if (a === 'y' || a === 'yes') { git.commit(msg); return console.log(green('✔ Committed.')); }
        if (a === 'n' || a === 'no') return console.log(yellow('Cancelled, nothing committed.'));
        if (a === 'e' || a === 'edit') {
          const edited = editMessage(msg);
          const problem = validate(edited);
          if (problem) { console.log(yellow(`  Edited message is not a valid Conventional Commit: ${problem}`)); continue; }
          msg = edited;
          show(msg);
          continue;
        }
        if (a === 'r' || a === 'regenerate') { avoid = msg; break; }
        console.log(red('  Please answer y, e, r or n.'));
      }
    }
  } finally {
    rl.close();
  }
}

main().catch((e) => {
  console.log();
  fail(e.message);
});
