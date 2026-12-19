// Pure helpers (no I/O) so they can be unit-tested.

export const MAX_MESSAGES = 60;
export const MAX_CHARS = 20000;

/** Validate and normalise the request body. Returns { messages } or { error }. */
export function validateMessages(body) {
  const list = body && body.messages;
  if (!Array.isArray(list) || list.length === 0) return { error: "`messages` must be a non-empty array." };
  if (list.length > MAX_MESSAGES) return { error: `Too many messages (max ${MAX_MESSAGES}).` };
  const messages = [];
  for (const m of list) {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string") {
      return { error: "Each message needs role 'user'|'assistant' and string content." };
    }
    if (m.content.length > MAX_CHARS) return { error: `A message is too long (max ${MAX_CHARS} characters).` };
    messages.push({ role: m.role, content: m.content });
  }
  if (messages[messages.length - 1].role !== "user") return { error: "The last message must come from the user." };
  return { messages };
}

/**
 * Incremental parser for an OpenAI-style SSE stream.
 * feed(chunk) returns the text deltas found so far; partial lines are buffered.
 */
export function createSSEParser() {
  let buffer = "";
  return {
    feed(chunk) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      const out = [];
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const delta = JSON.parse(data).choices?.[0]?.delta?.content;
          if (delta) out.push(delta);
        } catch {
          /* ignore malformed keep-alive lines */
        }
      }
      return out;
    },
  };
}

/** Friendly message for an upstream HTTP status. */
export function upstreamError(status, detail = "") {
  const map = {
    401: "The API key was rejected (401). Check OPENAI_API_KEY.",
    403: "Access denied by the AI provider (403).",
    404: "Model or endpoint not found (404). Check OPENAI_MODEL and OPENAI_BASE_URL.",
    429: "Rate limit or quota exceeded (429). Try again shortly.",
  };
  const base = map[status] || `The AI provider returned an error (${status}).`;
  return detail ? `${base} ${detail}`.slice(0, 400) : base;
}

/** Demo-mode reply: a markdown answer that echoes the question, split into small chunks. */
export function mockChunks(question) {
  const q = question.trim().slice(0, 200);
  const text = [
    "### Demo mode 🧪\n\n",
    `You asked: *${q}*\n\n`,
    "No `OPENAI_API_KEY` is configured, so this is a canned reply. Set a key in `.env` for real answers.\n\n",
    "**What this UI renders:**\n\n",
    "- Headings, **bold**, *italic* and lists\n",
    "- Tables and task lists (GitHub-flavoured Markdown)\n",
    "- Syntax-highlighted code with a copy button\n\n",
    "| Feature | Status |\n|---|---|\n| Streaming | ✅ |\n| Markdown | ✅ |\n\n",
    "```js\nconst greet = (name) => `Hello, ${name}!`;\nconsole.log(greet(\"world\"));\n```\n",
  ].join("");
  return text.match(/[\s\S]{1,6}/g);
}
