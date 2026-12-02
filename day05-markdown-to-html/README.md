# 📝 md2html — Markdown to HTML Converter

> **Day 5 / 30 — Daily Coding Project** · Go · Lightweight Automation

A super-fast command-line tool that turns Markdown files — or whole folders of them — into polished, self-contained HTML pages. Every page uses a modern built-in template: responsive layout, light/dark mode with a toggle, a sticky table of contents, copy buttons on code blocks and a reading-progress bar.

The Markdown parser is written from scratch with **only the Go standard library**: no dependencies, one static binary.

![Light theme](assets/screenshot-light.png)

| Dark mode | Mobile |
|---|---|
| ![Dark theme](assets/screenshot-dark.png) | ![Mobile layout](assets/screenshot-mobile.png) |

## ✨ Features

| | |
|---|---|
| ⚡ **Fast** | Pure Go, linear-time parser, files converted in parallel across all CPU cores |
| 🧩 **Markdown coverage** | Headings (ATX + setext), emphasis, links, images, reference links, autolinks, code spans, fenced & indented code, blockquotes, nested lists, hard breaks, escapes, entities |
| 🐙 **GitHub extras** | Tables with alignment, task lists `- [x]`, `~~strikethrough~~`, bare URL links, alerts `> [!NOTE]` / `TIP` / `IMPORTANT` / `WARNING` / `CAUTION` |
| 🎨 **Built-in template** | Responsive, light/dark/auto theme with toggle, sticky TOC with scroll-spy, code copy buttons, heading anchors, reading time, print styles |
| 🗂️ **Whole folders** | Converts a docs tree, mirrors sub-folders, rewrites `guide.md` links to `guide.html`, skips `.git` / `node_modules` |
| 👀 **Watch mode** | `--watch` rebuilds pages the moment you save |
| 🛡️ **Safe by default** | Raw HTML is escaped and `javascript:` links are neutralised unless you pass `--unsafe` |
| 🧾 **Front matter** | `title`, `description`, `author`, `date`, `lang` from a leading `---` block |
| 🖥️ **Friendly CLI** | Coloured output, clear error messages, stdin/stdout piping, honours `NO_COLOR` |

## 📋 Prerequisites

- **Go 1.22+** — check with `go version` ([download](https://go.dev/dl/))
- No third-party packages. Syntax colouring in the generated pages loads highlight.js from a CDN when the page is opened online (disable with `--no-highlight`); everything else works offline.

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day05-markdown-to-html

go build -o md2html ./cmd/md2html    # creates ./md2html (use -o md2html.exe on Windows)
./md2html --help
```

Prefer not to build? `go run ./cmd/md2html <args>` works too. To install it on your `PATH`: `go install ./cmd/md2html`

## 🚀 How to Run

```
md2html [options] <file.md | folder | -> ...
```

### 1. Convert one file

```bash
./md2html examples/showcase.md --toc
```

```
md2html v1.0.0 · Markdown → HTML

  ✔ examples/showcase.md → examples/showcase.html  1009 B → 20.7 KB · 740µs

1 converted in 761µs · 1.26 MB/s
```

Open `examples/showcase.html` in a browser to see the template.

### 2. Convert a whole docs folder

```bash
./md2html docs/ -o public/ --toc
```

```
md2html v1.0.0 · Markdown → HTML

  ✔ docs/faq.md → public/faq.html  6 B → 17.7 KB · 580µs
  ✔ docs/guide/setup.md → public/guide/setup.html  34 B → 18.2 KB · 485µs
  ✔ docs/index.md → public/index.html  37 B → 17.7 KB · 81µs

3 converted in 999µs · 75.3 KB/s
```

Sub-folders are mirrored, and a link like `[setup](guide/setup.md)` becomes `guide/setup.html` so the site works when you click around.

### 3. Pipe through stdin / stdout

```bash
echo '# Hello *Go*' | ./md2html - --fragment
```

```html
<h1 id="hello-go">Hello <em>Go</em><a class="anchor" href="#hello-go" aria-label="Link to this section">#</a></h1>
```

When HTML goes to stdout, status messages move to stderr, so `> page.html` stays clean.

### 4. Live preview while writing

```bash
./md2html notes/ -o preview/ --watch
```

Every save rebuilds just the changed page. Stop with `Ctrl+C`.

### 5. Errors are explained, not dumped

```bash
./md2html docs/missing.md docs/faq.md -o public/
```

```
  ✖ docs/missing.md: no such file or folder
  ✔ docs/faq.md → public/faq.html  6 B → 17.7 KB · 527µs

1 converted, 1 failed in 550µs · 10.6 KB/s
```

Exit codes: `0` success, `1` one or more files failed, `2` bad command-line usage.

### All options

| Option | Description |
|---|---|
| `-o, --out PATH` | Output file (single input) or folder (several inputs / folders). Default: next to each source with `.html` |
| `-t, --title TEXT` | Page title. Default: front matter → first `#` heading → file name |
| `--toc` | Add a table of contents (sticky sidebar on wide screens, collapsible on mobile) |
| `--theme MODE` | `auto` (follows the OS), `light` or `dark`. Readers can still toggle |
| `--css FILE` | Append your own CSS to the built-in stylesheet |
| `--fragment` | Output only the HTML body, without the page template |
| `--unsafe` | Keep raw HTML from the Markdown (escaped by default) — only for trusted files |
| `--no-highlight` | Don't load highlight.js |
| `--keep-md-links` | Don't rewrite links to `.md` files |
| `-w, --watch` | Rebuild automatically when files change |
| `-j, --jobs N` | Parallel workers (default: CPU cores) |
| `-q, --quiet` | Only print errors |
| `--no-color` | Plain output (the `NO_COLOR` env var also works) |
| `-v, --version` / `-h, --help` | Version / help |

Flags can go before or after file names.

### Front matter

```markdown
---
title: Release Notes
description: What changed in version 2
author: Filbert
date: 2026-11-25
lang: en
---
# Release Notes
```

The description appears under the title and in the page's `<meta>` tags.

## 🧪 Tests

```bash
go test ./...                                     # 98 test cases
go test ./internal/markdown -bench . -benchmem    # parser benchmark
go vet ./...
```

The suite covers the Markdown syntax (blocks, inline, edge cases), safe vs unsafe mode, adversarial input that must stay fast, the page template, and the CLI end to end (folders, stdin, errors, exit codes and watch mode).

## 🗂️ Project Structure

```
day05-markdown-to-html/
├── cmd/md2html/
│   ├── main.go                 # CLI: flags, job planning, parallel conversion, watch mode
│   ├── color.go                # ANSI colours and size formatting
│   └── main_test.go            # end-to-end CLI tests
├── internal/
│   ├── markdown/
│   │   ├── block.go            # block parser: headings, lists, tables, quotes, code
│   │   ├── inline.go           # inline parser: emphasis, links, code spans, autolinks
│   │   └── markdown_test.go
│   └── render/
│       ├── render.go           # front matter, TOC, page assembly
│       ├── template.html       # built-in page template (embedded in the binary)
│       └── render_test.go
├── examples/showcase.md        # sample document with every feature
├── assets/                     # README screenshots
├── go.mod
└── README.md
```

## 🧠 How It Works

1. **Normalise** — strips a UTF-8 BOM, fixes line endings, repairs invalid UTF-8, expands leading tabs and collects reference-link definitions.
2. **Block pass** — walks the lines once, recognising each block (fences, headings, quotes, tables, lists…) and recursing into quotes and list items. Lists track "tight" vs "loose" spacing like CommonMark.
3. **Inline pass** — tokenises each paragraph into text and delimiter runs, then pairs `*`, `_` and `~` with the CommonMark delimiter algorithm. A linked list and precomputed bracket pairs keep it linear even on hostile input such as `[[[[…`.
4. **Render** — the HTML fragment, TOC and metadata go into the template embedded with `go:embed`; `html/template` escapes titles and descriptions.

## 📄 License

MIT — see [../LICENSE](../LICENSE).
