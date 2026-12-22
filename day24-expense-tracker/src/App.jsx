import { useEffect, useMemo, useRef, useState } from "react";
import { Donut, Bars } from "./Charts.jsx";
import * as L from "./lib.js";

const THEME_KEY = "expense-tracker-theme";
const monthName = (m) => new Date(m + "-01T00:00:00Z").toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function TxForm({ initial, onSave, onCancel }) {
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value, ...(k === "type" ? { category: L.CATEGORIES[e.target.value][0] } : {}) }));
  const cats = L.CATEGORIES[f.type];
  const list = cats.includes(f.category) || !f.category ? cats : [f.category, ...cats]; // keeps imported custom categories editable
  const submit = (e) => {
    e.preventDefault();
    const { errors: er, value } = L.validateTransaction(f);
    setErrors(er);
    if (value) onSave(value);
  };
  const err = (k) => errors[k] && <span className="err" role="alert">{errors[k]}</span>;
  return (
    <form className="card form" onSubmit={submit} noValidate>
      <h2>{initial.id ? "Edit transaction" : "Add transaction"}</h2>
      <div className="seg" role="group" aria-label="Type">
        {["expense", "income"].map((t) => (
          <button type="button" key={t} className={f.type === t ? "on " + t : ""} aria-pressed={f.type === t} onClick={() => set("type")({ target: { value: t } })}>{t}</button>
        ))}
      </div>
      <label>Amount<input inputMode="decimal" placeholder="0.00" value={f.amount} onChange={set("amount")} aria-invalid={!!errors.amount} />{err("amount")}</label>
      <label>Category<select value={f.category} onChange={set("category")}>{list.map((c) => <option key={c}>{c}</option>)}</select>{err("category")}</label>
      <label>Date<input type="date" value={f.date} onChange={set("date")} aria-invalid={!!errors.date} />{err("date")}</label>
      <label>Note<input maxLength={200} placeholder="Optional" value={f.note} onChange={set("note")} />{err("note")}</label>
      <div className="row">
        <button className="btn primary" type="submit">{initial.id ? "Save changes" : "Add"}</button>
        {initial.id && <button className="btn" type="button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function Budgets({ budgets, status, onSet }) {
  const [cat, setCat] = useState(L.CATEGORIES.expense[0]);
  const [amt, setAmt] = useState("");
  const [err, setErr] = useState("");
  const add = (e) => {
    e.preventDefault();
    const n = Number(String(amt).replace(",", "."));
    if (!Number.isFinite(n) || n <= 0 || n > 1e9) return setErr("Enter a budget greater than 0.");
    setErr(""); onSet(cat, L.round2(n)); setAmt("");
  };
  return (
    <section className="card">
      <h2>Monthly budgets</h2>
      {status.length === 0 && <p className="empty">No budgets yet. Set a limit per category below.</p>}
      {status.map((b) => (
        <div className="budget" key={b.category}>
          <div className="b-head">
            <strong>{b.category}</strong>
            <span className={b.over ? "neg" : ""}>{L.money(b.spent)} / {L.money(b.limit)}</span>
            <button className="icon" aria-label={`Remove ${b.category} budget`} onClick={() => onSet(b.category, null)}>×</button>
          </div>
          <div className="track" role="progressbar" aria-valuenow={Math.min(b.pct, 100)} aria-valuemin="0" aria-valuemax="100" aria-label={`${b.category} budget used`}>
            <div className={"fill " + (b.over ? "over" : b.pct >= 80 ? "warn" : "ok")} style={{ width: Math.min(b.pct, 100) + "%" }} />
          </div>
          <small className={b.over ? "neg" : "muted"}>{b.over ? `Over by ${L.money(b.spent - b.limit)}` : `${b.pct}% used`}</small>
        </div>
      ))}
      <form className="row budget-form" onSubmit={add}>
        <select aria-label="Budget category" value={cat} onChange={(e) => setCat(e.target.value)}>{L.CATEGORIES.expense.map((c) => <option key={c}>{c}</option>)}</select>
        <input aria-label="Budget amount" inputMode="decimal" placeholder="Limit" value={amt} onChange={(e) => setAmt(e.target.value)} />
        <button className="btn" type="submit">{budgets[cat] ? "Update" : "Set"}</button>
      </form>
      {err && <span className="err" role="alert">{err}</span>}
    </section>
  );
}

export default function App() {
  const [data, setData] = useState(() => L.loadData(localStorage));
  const [month, setMonth] = useState(() => L.todayStr().slice(0, 7));
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "light");
  const [filters, setFilters] = useState({ type: "all", category: "all", query: "" });
  const [editing, setEditing] = useState(null);
  const [toast, setToast] = useState(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const fileRef = useRef(), jsonRef = useRef();

  useEffect(() => setSaveFailed(!L.saveData(localStorage, data)), [data]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
  }, [theme]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); } }, [toast]);

  const say = (text, bad) => setToast({ text, bad });
  const monthTxs = useMemo(() => data.transactions.filter((t) => L.monthOf(t.date) === month), [data, month]);
  const sum = L.summarize(monthTxs);
  const cats = useMemo(() => L.byCategory(monthTxs), [monthTxs]);
  const series = useMemo(() => L.monthlySeries(data.transactions, month), [data, month]);
  const shown = useMemo(() => L.filterTransactions(monthTxs, filters), [monthTxs, filters]);
  const budgetRows = useMemo(() => L.budgetStatus(data.budgets, monthTxs), [data.budgets, monthTxs]);
  const allCats = [...new Set([...L.CATEGORIES.expense, ...L.CATEGORIES.income, ...monthTxs.map((t) => t.category)])];
  const blank = { type: "expense", amount: "", category: L.CATEGORIES.expense[0], date: month === L.todayStr().slice(0, 7) ? L.todayStr() : month + "-01", note: "" };

  const save = (t) => {
    setData((d) => ({ ...d, transactions: d.transactions.some((x) => x.id === t.id) ? d.transactions.map((x) => (x.id === t.id ? t : x)) : [...d.transactions, t] }));
    setMonth(L.monthOf(t.date));
    say(editing ? "Transaction updated." : "Transaction added.");
    setEditing(null);
  };
  const remove = (t) => {
    if (!window.confirm(`Delete "${t.note || t.category}" (${L.money(t.amount)})?`)) return;
    setData((d) => ({ ...d, transactions: d.transactions.filter((x) => x.id !== t.id) }));
    if (editing?.id === t.id) setEditing(null);
    say("Transaction deleted.");
  };
  const setBudget = (cat, v) => setData((d) => {
    const budgets = { ...d.budgets };
    if (v == null) delete budgets[cat]; else budgets[cat] = v;
    return { ...d, budgets };
  });

  const readFile = (ref, handler) => async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5e6) return say("File is too large (max 5 MB).", true);
    try { handler(await file.text()); } catch (err) { say(err.message || "Could not read the file.", true); }
  };
  const importCSV = (text) => {
    const { items, errors } = L.fromCSV(text);
    if (!items.length) return say(errors[0] ? `Nothing imported. ${errors[0]}` : "No transactions found in the file.", true);
    const { merged, added, skipped } = L.mergeTransactions(data.transactions, items);
    setData((d) => ({ ...d, transactions: merged }));
    say(`Imported ${added} transaction(s)` + (skipped ? `, ${skipped} duplicate(s) skipped` : "") + (errors.length ? `, ${errors.length} invalid row(s) ignored (${errors[0]})` : "") + ".", errors.length > 0);
  };
  const restore = (text) => {
    let raw;
    try { raw = JSON.parse(text); } catch { throw new Error("That file is not valid JSON."); }
    if (!raw || !Array.isArray(raw.transactions)) throw new Error("That file is not an expense tracker backup.");
    const clean = L.sanitizeData(raw);
    if (!window.confirm(`Replace all current data with the backup (${clean.transactions.length} transactions)?`)) return;
    setData(clean);
    say(`Backup restored (${clean.transactions.length} transactions).`);
  };

  const rate = sum.savingsRate;
  return (
    <div className="app">
      <header className="top">
        <h1>💸 Expense Tracker</h1>
        <div className="month">
          <button className="btn" aria-label="Previous month" onClick={() => setMonth(L.shiftMonth(month, -1))}>‹</button>
          <input type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button className="btn" aria-label="Next month" onClick={() => setMonth(L.shiftMonth(month, 1))}>›</button>
        </div>
        <div className="row tools">
          <button className="btn" onClick={() => download(`transactions-${month}.csv`, L.toCSV(monthTxs), "text/csv")} disabled={!monthTxs.length}>CSV ↓ (month)</button>
          <button className="btn" onClick={() => download("transactions-all.csv", L.toCSV(data.transactions), "text/csv")} disabled={!data.transactions.length}>CSV ↓ (all)</button>
          <button className="btn" onClick={() => fileRef.current.click()}>CSV ↑</button>
          <button className="btn" onClick={() => download("expense-tracker-backup.json", JSON.stringify({ ...data, version: L.VERSION }, null, 2), "application/json")}>Backup</button>
          <button className="btn" onClick={() => jsonRef.current.click()}>Restore</button>
          <button className="btn" aria-label="Toggle dark mode" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "☀️" : "🌙"}</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={readFile(fileRef, importCSV)} />
          <input ref={jsonRef} type="file" accept=".json,application/json" hidden onChange={readFile(jsonRef, restore)} />
        </div>
      </header>

      {saveFailed && <div className="banner" role="alert">Browser storage is unavailable or full — changes will be lost when you close this tab. Use Backup to keep a copy.</div>}

      <section className="cards" aria-label="Summary">
        <div className="card stat"><span>Income</span><strong className="pos">{L.money(sum.income)}</strong></div>
        <div className="card stat"><span>Expenses</span><strong className="neg">{L.money(sum.expense)}</strong></div>
        <div className="card stat"><span>Balance</span><strong className={sum.balance < 0 ? "neg" : ""}>{L.money(sum.balance)}</strong></div>
        <div className="card stat"><span>Savings rate</span><strong className={rate != null && rate < 0 ? "neg" : ""}>{rate == null ? "—" : rate + "%"}</strong></div>
      </section>

      <main className="grid">
        <div className="col">
          <TxForm key={editing?.id || "new" + month} initial={editing || blank} onSave={save} onCancel={() => setEditing(null)} />
          <Budgets budgets={data.budgets} status={budgetRows} onSet={setBudget} />
        </div>
        <div className="col">
          <section className="card"><h2>Spending by category · {monthName(month)}</h2><Donut data={cats} /></section>
          <section className="card">
            <h2>Last 6 months</h2>
            <Bars series={series} />
            <div className="legend inline"><span><i className="dot inc" /> Income</span><span><i className="dot exp" /> Expenses</span></div>
          </section>
        </div>
        <section className="card wide">
          <div className="list-head">
            <h2>Transactions <small className="muted">({shown.length})</small></h2>
            <div className="row filters">
              <input type="search" aria-label="Search" placeholder="Search note, category, amount…" value={filters.query} onChange={(e) => setFilters({ ...filters, query: e.target.value })} />
              <select aria-label="Filter type" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
                <option value="all">All types</option><option value="income">Income</option><option value="expense">Expense</option>
              </select>
              <select aria-label="Filter category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
                <option value="all">All categories</option>{allCats.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="empty">{monthTxs.length ? "No transactions match your filters." : `No transactions in ${monthName(month)} yet. Add your first one!`}</p>
          ) : (
            <ul className="txs">
              {shown.map((t) => (
                <li key={t.id}>
                  <span className="date">{t.date.slice(5)}</span>
                  <span className="info"><strong>{t.category}</strong>{t.note && <small className="muted">{t.note}</small>}</span>
                  <span className={"amt " + (t.type === "income" ? "pos" : "neg")}>{t.type === "income" ? "+" : "−"}{L.money(t.amount)}</span>
                  <span className="acts">
                    <button className="icon" aria-label={`Edit ${t.category} ${t.date}`} onClick={() => { setEditing(t); window.scrollTo({ top: 0, behavior: "smooth" }); }}>✎</button>
                    <button className="icon" aria-label={`Delete ${t.category} ${t.date}`} onClick={() => remove(t)}>🗑</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      {toast && <div className={"toast" + (toast.bad ? " bad" : "")} role="status">{toast.text}</div>}
    </div>
  );
}
