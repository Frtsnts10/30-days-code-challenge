# 💬 AI Chat UI — Day 29 / 30

A ChatGPT-style chat interface: a **React** front end and a tiny **Node.js** server (no Express) that streams answers from any **OpenAI-compatible** API (OpenAI, Groq, OpenRouter, Ollama, …).

- Streaming responses with a **Stop** button
- **Markdown rendering** (GitHub-flavoured: tables, task lists, lists, quotes) with **syntax-highlighted code** and a per-block **Copy** button
- Multiple conversations in a sidebar, auto-titled, stored in your browser (`localStorage`)
- Light/dark theme, responsive layout (slide-in sidebar on mobile)
- **Demo mode**: works with no API key, so you can try the UI immediately
- API key stays on the server (`.env`), never in the browser
- Friendly errors: bad key, rate limit, network failure, invalid input

## Prerequisites

- Node.js 18+ and npm

## Install & run

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day29-ai-chat-ui

npm install
cp .env.example .env     # optional: add OPENAI_API_KEY for real answers
npm run build
npm start
```

Open <http://localhost:3000>. Example output:

```
AI Chat UI on http://localhost:3000  [live: gpt-4o-mini]
AI Chat UI on http://localhost:3000  [demo mode (no OPENAI_API_KEY)]
```

Development with hot reload: run `npm start` in one terminal and `npm run dev` in another, then open <http://localhost:5173>.

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | _(empty → demo mode)_ | API key |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint, e.g. `http://localhost:11434/v1` for Ollama |
| `OPENAI_MODEL` | `gpt-4o-mini` | Model name |
| `SYSTEM_PROMPT` | helpful assistant | System instruction |
| `PORT` | `3000` | Server port |

## API

- `GET /api/health` → `{"ok":true,"mode":"demo"|"live","model":"..."}`
- `POST /api/chat` with `{"messages":[{"role":"user","content":"Hi"}]}` → Server-Sent Events: `{"delta":"..."}` chunks, then `{"done":true}` (or `{"error":"..."}`)

## Tests

```bash
npm test      # 7 tests: validation, SSE parser, demo streaming, upstream proxy + errors
```

## Structure

```
day29-ai-chat-ui/
├── client/
│   ├── index.html
│   └── src/ (main.jsx, App.jsx, Markdown.jsx, api.js, styles.css)
├── server/
│   ├── index.js         # HTTP server, streaming proxy, static files
│   ├── chat.js          # validation, SSE parser, demo reply
│   └── server.test.js
├── vite.config.js
├── package.json
└── .env.example
```

## License

MIT — see [../LICENSE](../LICENSE).
