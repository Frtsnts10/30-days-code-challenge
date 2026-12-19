import React, { useEffect, useRef, useState } from "react";
import Markdown from "./Markdown.jsx";
import { streamChat } from "./api.js";

const STORE = "ai-chat-ui:v1";
const uid = () => Math.random().toString(36).slice(2, 10);
const newChat = () => ({ id: uid(), title: "New chat", messages: [] });

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE));
    if (d && Array.isArray(d.chats) && d.chats.length) return d;
  } catch {
    /* corrupt or unavailable storage */
  }
  const c = newChat();
  return { chats: [c], active: c.id };
}

const SUGGESTIONS = ["Explain closures in JavaScript with an example", "Write a Python script that renames files in bulk", "Compare REST and GraphQL in a table", "Give me a 3-day workout plan as a checklist"];

export default function App() {
  const [state, setState] = useState(load);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem("ai-chat-ui:theme") || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  const abortRef = useRef(null);
  const endRef = useRef(null);

  const chat = state.chats.find((c) => c.id === state.active) || state.chats[0];

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch {
      /* storage full: keep working in memory */
    }
  }, [state]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("ai-chat-ui:theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setMode).catch(() => setMode({ mode: "offline" }));
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.messages, busy]);

  const patch = (id, fn) => setState((s) => ({ ...s, chats: s.chats.map((c) => (c.id === id ? fn(c) : c)) }));

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    setError("");
    setInput("");
    const id = chat.id;
    const history = [...chat.messages, { role: "user", content: text }];
    patch(id, (c) => ({ ...c, title: c.messages.length ? c.title : text.slice(0, 40), messages: [...history, { role: "assistant", content: "" }] }));
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await streamChat(history, (d) => patch(id, (c) => {
        const m = c.messages.slice();
        m[m.length - 1] = { ...m[m.length - 1], content: m[m.length - 1].content + d };
        return { ...c, messages: m };
      }), ctrl.signal);
    } catch (e) {
      if (e.name !== "AbortError") setError(e.message);
    } finally {
      // drop an empty assistant bubble (error before any text)
      patch(id, (c) => (c.messages.at(-1)?.content === "" ? { ...c, messages: c.messages.slice(0, -1) } : c));
      setBusy(false);
      abortRef.current = null;
    }
  }

  const stop = () => abortRef.current?.abort();
  const select = (id) => { setState((s) => ({ ...s, active: id })); setMenu(false); setError(""); };
  const create = () => {
    if (busy) return;
    if (chat.messages.length === 0) return setMenu(false);
    const c = newChat();
    setState((s) => ({ chats: [c, ...s.chats], active: c.id }));
    setMenu(false);
    setError("");
  };
  const remove = (id) => {
    if (busy && id === chat.id) stop();
    setState((s) => {
      const rest = s.chats.filter((c) => c.id !== id);
      if (!rest.length) { const c = newChat(); return { chats: [c], active: c.id }; }
      return { chats: rest, active: s.active === id ? rest[0].id : s.active };
    });
  };
  const onKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); }
  };

  return (
    <div className="app">
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <button className="new" onClick={create}>＋ New chat</button>
        <nav>
          {state.chats.map((c) => (
            <div key={c.id} className={`item ${c.id === chat.id ? "active" : ""}`}>
              <button className="title" onClick={() => select(c.id)} title={c.title}>{c.title}</button>
              <button className="del" onClick={() => remove(c.id)} aria-label={`Delete chat ${c.title}`}>✕</button>
            </div>
          ))}
        </nav>
        <div className="foot">
          <span className={`dot ${mode?.mode || ""}`} />
          {mode ? (mode.mode === "live" ? `Live · ${mode.model}` : mode.mode === "demo" ? "Demo mode (no API key)" : "Server offline") : "Connecting…"}
        </div>
      </aside>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}

      <main>
        <header>
          <button className="icon burger" onClick={() => setMenu(true)} aria-label="Open menu">☰</button>
          <h1>{chat.title}</h1>
          <button className="icon" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Toggle theme">{theme === "dark" ? "☀️" : "🌙"}</button>
        </header>

        <section className="messages">
          {chat.messages.length === 0 ? (
            <div className="empty">
              <div className="logo">💬</div>
              <h2>How can I help you today?</h2>
              <div className="chips">
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}
              </div>
            </div>
          ) : (
            chat.messages.map((m, i) => (
              <div key={i} className={`row ${m.role}`}>
                <div className="avatar">{m.role === "user" ? "🧑" : "🤖"}</div>
                <div className="bubble">
                  {m.role === "user" ? <p className="plain">{m.content}</p> : m.content ? <Markdown text={m.content} /> : <span className="typing"><i /><i /><i /></span>}
                </div>
              </div>
            ))
          )}
          {error && <div className="error" role="alert">⚠️ {error}</div>}
          <div ref={endRef} />
        </section>

        <footer>
          <form onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <textarea value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} placeholder="Message AI… (Enter to send, Shift+Enter for a new line)" rows={1} maxLength={20000} />
            {busy ? <button type="button" className="send stop" onClick={stop} aria-label="Stop generating">■</button> : <button className="send" disabled={!input.trim()} aria-label="Send">➤</button>}
          </form>
          <small>AI can make mistakes. Chats are stored only in your browser.</small>
        </footer>
      </main>
    </div>
  );
}
