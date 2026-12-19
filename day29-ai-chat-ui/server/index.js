import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateMessages, createSSEParser, upstreamError, mockChunks } from "./chat.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");

/** Minimal .env loader (no dependency); real environment variables win. */
function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/i);
      if (m && !m[1].startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no .env is fine */
  }
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon" };

function json(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("Request body too large."), { status: 413 }));
        req.destroy();
      } else parts.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function createServer(cfg) {
  const live = Boolean(cfg.apiKey);

  async function chat(req, res) {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, e.status || 400, { error: e.message });
    }
    const { messages, error } = validateMessages(body);
    if (error) return json(res, 400, { error });

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    const ctrl = new AbortController();
    res.on("close", () => ctrl.abort()); // client pressed "Stop" or left

    try {
      if (!live) {
        for (const c of mockChunks(messages[messages.length - 1].content)) {
          if (ctrl.signal.aborted) return;
          send({ delta: c });
          await new Promise((r) => setTimeout(r, 15));
        }
      } else {
        const upstream = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({
            model: cfg.model,
            stream: true,
            messages: [{ role: "system", content: cfg.systemPrompt }, ...messages],
          }),
        });
        if (!upstream.ok) {
          let detail = "";
          try {
            detail = (await upstream.json())?.error?.message || "";
          } catch {
            /* body not JSON */
          }
          send({ error: upstreamError(upstream.status, detail) });
        } else {
          const parser = createSSEParser();
          const decoder = new TextDecoder();
          for await (const chunk of upstream.body) {
            for (const d of parser.feed(decoder.decode(chunk, { stream: true }))) send({ delta: d });
          }
        }
      }
      send({ done: true });
    } catch (e) {
      if (!ctrl.signal.aborted) send({ error: `Could not reach the AI provider: ${e.cause?.code || e.message}` });
    }
    res.end();
  }

  function serveStatic(req, res) {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(DIST, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(DIST)) return json(res, 403, { error: "Forbidden" });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    if (!fs.existsSync(file)) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      return res.end("Frontend not built. Run `npm run build` first.");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  }

  return http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://x");
    if (pathname === "/api/health" && req.method === "GET") return json(res, 200, { ok: true, mode: live ? "live" : "demo", model: live ? cfg.model : "demo" });
    if (pathname === "/api/chat" && req.method === "POST") return chat(req, res);
    if (pathname.startsWith("/api/")) return json(res, 404, { error: "Not found" });
    if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });
    serveStatic(req, res);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadEnv();
  const cfg = {
    apiKey: process.env.OPENAI_API_KEY || "",
    baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    systemPrompt: process.env.SYSTEM_PROMPT || "You are a helpful assistant. Answer in Markdown.",
  };
  const port = Number(process.env.PORT) || 3000;
  const server = createServer(cfg);
  server.on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${port} is already in use. Set PORT to another value.` : e.message);
    process.exit(1);
  });
  server.listen(port, () => console.log(`AI Chat UI on http://localhost:${port}  [${cfg.apiKey ? `live: ${cfg.model}` : "demo mode (no OPENAI_API_KEY)"}]`));
}
