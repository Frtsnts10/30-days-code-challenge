# 🤖 Smart Git Commit (`sgc`) — Day 20 / 30

A zero-dependency Node.js CLI that reads your **staged diff**, asks an OpenAI-compatible chat API for a [Conventional Commits](https://www.conventionalcommits.org/) message, shows it, and commits only after you confirm.

- Friendly errors: not a repo, nothing staged, missing key, 401/403, 404 (bad model), 429, 5xx, network down, timeout
- Skips lockfiles, minified files and binaries; truncates huge diffs (4 KB per file, 24 KB total) and tells the model so
- Validates the model's answer (type, `scope`, length, no trailing period, blank line before body) and **retries once** with the problem spelled out
- Works with any OpenAI-compatible endpoint (OpenAI, OpenRouter, Ollama, LM Studio…) via `OPENAI_BASE_URL`

## Prerequisites

- Node.js 20.12+ (22 recommended; uses built-in `fetch`, `parseArgs`, `loadEnvFile`) and `git`
- An API key for an OpenAI-compatible service

## Clone & install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day20-smart-git-commit
cp .env.example .env        # then put your OPENAI_API_KEY inside
npm link                    # optional: makes the `sgc` command available globally
```

No `npm install` is needed. Without `npm link`, run `node /path/to/day20-smart-git-commit/src/cli.js` instead of `sgc`. A `.env` in the folder where you run the command is loaded automatically; otherwise export the variables in your shell.

| Variable | Required | Default |
|---|---|---|
| `OPENAI_API_KEY` | yes | – |
| `OPENAI_BASE_URL` | no | `https://api.openai.com/v1` |
| `OPENAI_MODEL` | no | `gpt-4o-mini` |

## Usage

```
sgc [options]

  -a, --all          stage tracked changes first (git add -u)
  -n, --dry-run      print the message, do not commit
  -y, --yes          commit without asking for confirmation
  -m, --model <id>   model to use (default: $OPENAI_MODEL or gpt-4o-mini)
  -t, --type <type>  force the commit type (feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)
  -h, --help         show this help
```

At the prompt: **y** commit · **e** edit in `$GIT_EDITOR`/`$VISUAL`/`$EDITOR` (re-validated) · **r** regenerate a different message · **n** cancel. Closing stdin cancels.

### Example

Output below is from a real run against a local mock server (see Tests):

```
$ git add greet.js
$ sgc
1 file(s) staged, model gpt-4o-mini
Generating commit message... done

  feat(greet): add farewell function

  Add bye() next to hello() so callers can say goodbye.

Commit? [y]es / [e]dit / [r]egenerate / [n] cancel: y
[master ff404e6] feat(greet): add farewell function
 1 file changed, 1 insertion(+)
✔ Committed.

$ sgc
✖ Nothing is staged. Run git add <files> or use sgc --all.
```

Privacy note: the (filtered, truncated) diff is sent to the API you configure. Don't use it on code you can't share with that provider.

## Tests

```bash
npm test
```

Unit tests cover validation/cleaning and diff filtering/truncation. The end-to-end tests create throw-away git repos and a local mock OpenAI-compatible HTTP server, then run the real CLI for y / r / n / e / `--yes` / `--dry-run` / `--all` / `--type` / `--model`, the retry-once logic, and the 401, 429, network, missing-key, nothing-staged and not-a-repo errors. They have not been run against the real OpenAI API.

## Structure

```
day20-smart-git-commit/
├── src/
│   ├── cli.js        # flags, prompt loop, colours, editor
│   ├── ai.js         # prompt, API call, error mapping, validate+retry
│   ├── diff.js       # per-file split, lockfile/binary skip, truncation
│   ├── message.js    # Conventional Commits cleaning and validation
│   └── git.js        # repo check, staged diff, add -u, commit
├── test/             # node:test unit + end-to-end (mock API server)
├── .env.example
├── package.json
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
