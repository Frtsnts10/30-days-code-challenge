import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { validateMessages, createSSEParser, upstreamError, mockChunks } from "./chat.js";
import { createServer } from "./index.js";

test("validateMessages accepts a valid conversation", () => {
  const r = validateMessages({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.messages.length, 1);
});

test("validateMessages rejects bad input", () => {
  for (const body of [null, {}, { messages: [] }, { messages: [{ role: "system", content: "x" }] }, { messages: [{ role: "user", content: 5 }] }, { messages: [{ role: "assistant", content: "x" }] }, { messages: [{ role: "user", content: "x".repeat(20001) }] }]) {
    assert.ok(validateMessages(body).error, JSON.stringify(body)?.slice(0, 60));
  }
});

test("SSE parser handles split chunks, [DONE] and junk", () => {
  const p = createSSEParser();
  const line = (t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;
  const full = line("Hel") + line("lo") + ": keep-alive\n\ndata: [DONE]\n\n";
  const out = [...p.feed(full.slice(0, 20)), ...p.feed(full.slice(20))];
  assert.equal(out.join(""), "Hello");
});

test("upstreamError maps known statuses", () => {
  assert.match(upstreamError(401), /key/i);
  assert.match(upstreamError(429), /Rate limit/);
  assert.match(upstreamError(500), /500/);
});

test("mockChunks reassembles to markdown containing the question", () => {
  assert.match(mockChunks("ping").join(""), /\*ping\*/);
});

function request(port, method, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, method, path, headers: { "Content-Type": "application/json" } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, data }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

test("HTTP: demo mode streams deltas and validates input", async () => {
  const server = createServer({ apiKey: "", baseUrl: "", model: "", systemPrompt: "" });
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  try {
    const health = JSON.parse((await request(port, "GET", "/api/health")).data);
    assert.equal(health.mode, "demo");

    const ok = await request(port, "POST", "/api/chat", { messages: [{ role: "user", content: "hello" }] });
    assert.equal(ok.status, 200);
    const events = ok.data.split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
    assert.ok(events.at(-1).done);
    assert.match(events.filter((e) => e.delta).map((e) => e.delta).join(""), /hello/);

    assert.equal((await request(port, "POST", "/api/chat", { messages: [] })).status, 400);
    assert.equal((await request(port, "POST", "/api/chat", "{bad json")).status, 400);
    assert.equal((await request(port, "GET", "/api/nope")).status, 404);
  } finally {
    server.close();
  }
});

test("HTTP: live mode proxies upstream stream and reports upstream errors", async () => {
  let mode = "ok";
  const fake = http.createServer((req, res) => {
    if (mode === "401") {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "bad key" } }));
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const t of ["Hi", " there"]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise((r) => fake.listen(0, r));
  const server = createServer({ apiKey: "k", baseUrl: `http://127.0.0.1:${fake.address().port}/v1`, model: "m", systemPrompt: "s" });
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  const parse = (d) => d.split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  try {
    const body = { messages: [{ role: "user", content: "x" }] };
    const r1 = parse((await request(port, "POST", "/api/chat", body)).data);
    assert.equal(r1.filter((e) => e.delta).map((e) => e.delta).join(""), "Hi there");
    mode = "401";
    const r2 = parse((await request(port, "POST", "/api/chat", body)).data);
    assert.match(r2[0].error, /rejected.*bad key/);
  } finally {
    server.close();
    fake.close();
  }
});
