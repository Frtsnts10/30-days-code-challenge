# 🗜️ Image Compressor CLI

> **Day 3 / 30 — Daily Coding Project** · Node.js · Lightweight Automation

Compress JPEG, PNG, WebP and AVIF images from the terminal and see **size before, size after and the percentage saved** for every file plus a total. Powered by [sharp](https://sharp.pixelplumbing.com/) (libvips), so it is fast and runs images in parallel.

## ✨ Features

- 📉 Per-file table: before / after / % saved with a colour-coded bar, and a grand total
- 🖼️ Files **or folders** (`-r` for sub-folders; the folder structure is mirrored in the output)
- 📐 Optional resize (`-w 1600`, never enlarges) and format conversion (`-f webp`)
- 🛡️ Originals are untouched by default (written to `./compressed`); `--overwrite` is opt-in and atomic (temp file + rename)
- 🧠 If a re-encode would not make the file smaller, the original is kept ("kept original")
- 🔍 `--dry-run` shows the savings without writing anything; `--json` for scripts
- 🧰 Friendly errors for corrupt, empty, missing or unsupported files — one bad file never stops the batch
- 🔄 Honours EXIF orientation; strips metadata by default (`--keep-metadata` to keep)

## 📋 Prerequisites

- **Node.js 18+** (`node -v`)

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day03-image-compressor
npm install
```

## 🚀 Usage

```bash
node bin/imgsqueeze.js <file|folder>... [options]
# or: npm link   → then just: imgsqueeze ...
```

| Option | Meaning |
|---|---|
| `-o, --out <dir>` | Output folder (default `./compressed`) |
| `-q, --quality <1-100>` | Quality, default 80 |
| `-w, --width <px>` | Max width, keeps aspect ratio |
| `-f, --format <fmt>` | `keep` (default), `jpeg`, `png`, `webp`, `avif` |
| `-r, --recursive` | Include sub-folders |
| `--overwrite` | Replace originals instead of writing to `--out` |
| `--dry-run` | Don't write files |
| `--keep-metadata` | Keep EXIF/ICC |
| `-j, --concurrency <n>` | Parallel images (default 4) |
| `--json` / `--no-color` | Machine output / plain text |

Exit codes: `0` ok · `1` some files failed or no images found · `2` invalid usage.

### Example

```text
$ node bin/imgsqueeze.js ./photos -q 70 -w 1200
🗜  imgsqueeze  Day 3 / 30
   2 image(s) · quality 70 · max width 1200px · format keep
   Output: /home/me/photos/compressed

FILE                                  BEFORE     AFTER   SAVED
sunset.jpg                            2.1 MB  213.2 KB   90.0%  █████████░
portrait.jpg                          1.3 MB  361.6 KB   73.8%  ███████░░░
──────────────────────────────────────────────────────────────────────
Total  3.4 MB → 574.8 KB   saved 2.9 MB (83.7%)
2 compressed · 0 kept as-is · 0 skipped · 0 failed
```

## 🧪 Tests

```bash
npm test    # 13 tests: compression, resize, conversion, keep-original, corrupt files, dry-run, overwrite, CLI exit codes
```

## 📁 Structure

```
day03-image-compressor/
├── bin/imgsqueeze.js      # CLI entry point
├── src/compress.js        # compression engine
├── src/format.js          # colours, sizes, bars
├── test/compress.test.js
├── package.json
├── .gitignore
└── README.md
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
