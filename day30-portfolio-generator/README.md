# 🧩 Portfolio Auto-Generator — Day 30 / 30

A Bash script that scans every `dayNN-*` folder in this repository, reads each project's `README.md` and generates a beautiful, responsive, single-file portfolio page (`index.html`) with search, dark mode and a progress bar. A GitHub Actions workflow rebuilds and publishes it to GitHub Pages on every push.

**How it works:** for each folder it takes the title (first `# ` heading, emoji becomes the card icon, `— Day N / 30` is stripped), the first prose paragraph as the description, the stack from the root README progress table (falling back to the `> Day N / 30 · Stack` line), and a file count. Folders without a README are skipped with a warning. All text is HTML-escaped.

## Prerequisites

- Bash 4+ and standard tools (`awk`, `sed`, `grep`, `find`) — nothing to install

## Usage

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day30-portfolio-generator
./portfolio.sh
```

Example output:

```
  ✔ day01-bulk-file-renamer (Python)
  ✔ day02-system-monitor-alert (Bash)
  ...
Done: 25 project(s) → /.../day30-portfolio-generator/dist/index.html
```

Open `dist/index.html` in a browser.

| Option | Meaning |
|---|---|
| `-r, --root DIR` | repository root to scan (default: parent folder) |
| `-o, --out DIR` | output directory (default: `./dist`) |
| `-t, --title TEXT` | page title |
| `-u, --url URL` | repository URL used for project links |
| `-q, --quiet` | print errors only |

## Tests

```bash
bash tests/run.sh      # 13 checks on a fake repo
```

## GitHub Actions

`.github/workflows/portfolio.yml` (repo root) runs the tests, generates the page and deploys it with GitHub Pages. Enable it once under **Settings → Pages → Source: GitHub Actions**.

## Structure

```
day30-portfolio-generator/
├── portfolio.sh      # the generator
├── tests/run.sh      # self-contained tests
├── .gitignore
└── README.md
```

## License

See [../LICENSE](../LICENSE) (MIT).
