# QR Studio – QR Code Generator Web (Day 14 / 30)

A single-page, zero-build web app that turns text, URLs, Wi-Fi credentials or an email draft into a QR code. Pick colours, module shape, size and error correction, then download as PNG or SVG, or copy the image to the clipboard. Everything runs in the browser; nothing is uploaded. Light and dark themes, responsive down to phone width.

Plain HTML/CSS/JS (no Tailwind or build step, so it works offline). The QR encoder is the MIT-licensed [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4, vendored in `vendor/`.

## Features

- Text / URL, Wi-Fi (`WIFI:` payload with proper escaping) and Email (`mailto:`) modes
- UTF-8 safe (accents, emoji)
- Custom foreground/background, size 128–1024 px, quiet zone, error correction L/M/Q/H
- Square, rounded or dot modules (the three corner eyes always stay square for reliable scanning)
- Friendly errors: too much data, invalid email, missing Wi-Fi password, no clipboard support

## Prerequisites

Just a modern browser. Node.js is only needed for the optional tests.

## Install & run

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day14-qr-code-generator
# open index.html in your browser, or serve it:
python3 -m http.server 8000   # then visit http://localhost:8000
```

Example: type `https://example.com` and the code appears instantly; the status line shows e.g. `Ready · version 2 · 25×25 modules`. Click **Download PNG** to get `qr-2026-12-11-09-30-00.png`.

## Tests

The end-to-end test renders codes in headless Chromium and decodes them back with jsQR (square/rounded/dot, UTF-8, Wi-Fi, mailto, overflow, downloads):

```bash
npm install --no-save playwright jsqr
node tests/e2e.js     # expected: 11 passed, 0 failed
```

## Structure

```
day14-qr-code-generator/
├── index.html
├── style.css
├── app.js
├── vendor/qrcode.js
├── tests/e2e.js
└── README.md
```

## License

MIT, see [../LICENSE](../LICENSE). Vendored encoder: MIT, © Kazuhiko Arase. "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.
