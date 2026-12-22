// Pure logic for the expense tracker (no DOM except the storage helpers taking a store argument).
export const STORAGE_KEY = "expense-tracker-data";
export const VERSION = 1;
export const CATEGORIES = {
  expense: ["Food", "Transport", "Housing", "Utilities", "Health", "Entertainment", "Shopping", "Education", "Other"],
  income: ["Salary", "Freelance", "Investment", "Gift", "Other"],
};
const MAX_AMOUNT = 1e9;

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const monthOf = (date) => date.slice(0, 7);
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const todayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function isValidDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Validate a draft transaction. Returns { errors: {field: msg}, value } (value only when no errors). */
export function validateTransaction(t) {
  const errors = {};
  const type = t.type;
  if (type !== "income" && type !== "expense") errors.type = "Choose income or expense.";
  const raw = typeof t.amount === "string" ? (/\./.test(t.amount) ? t.amount.replace(/,/g, "") : t.amount.replace(",", ".")).trim() : t.amount;
  const amount = raw === "" || raw == null ? NaN : Number(raw);
  if (!Number.isFinite(amount)) errors.amount = "Enter a valid amount.";
  else if (amount <= 0) errors.amount = "Amount must be greater than 0.";
  else if (amount > MAX_AMOUNT) errors.amount = "Amount is too large.";
  const category = String(t.category ?? "").trim();
  if (!category) errors.category = "Pick a category.";
  else if (category.length > 40) errors.category = "Category is too long (max 40).";
  if (!isValidDate(t.date)) errors.date = "Enter a valid date.";
  const note = String(t.note ?? "").trim();
  if (note.length > 200) errors.note = "Note is too long (max 200).";
  if (Object.keys(errors).length) return { errors };
  return { errors, value: { id: t.id || newId(), type, amount: round2(amount), category, date: t.date, note } };
}

export const emptyData = () => ({ version: VERSION, transactions: [], budgets: {} });

/** Turn arbitrary parsed JSON into a clean data object, dropping invalid entries. */
export function sanitizeData(raw) {
  const data = emptyData();
  if (!raw || typeof raw !== "object") return data;
  const seen = new Set();
  for (const t of Array.isArray(raw.transactions) ? raw.transactions : []) {
    if (!t || typeof t !== "object") continue;
    const { value } = validateTransaction(t);
    if (value && !seen.has(value.id)) { seen.add(value.id); data.transactions.push(value); }
  }
  if (raw.budgets && typeof raw.budgets === "object" && !Array.isArray(raw.budgets)) {
    for (const [k, v] of Object.entries(raw.budgets)) {
      const n = Number(v);
      if (k.trim() && Number.isFinite(n) && n > 0 && n <= MAX_AMOUNT) data.budgets[k.trim()] = round2(n);
    }
  }
  return data;
}

export function loadData(store) {
  try {
    const text = store.getItem(STORAGE_KEY);
    if (!text) return emptyData();
    const raw = JSON.parse(text);
    // Versions above ours are read best-effort; older ones would be migrated here.
    return sanitizeData(raw);
  } catch {
    return emptyData();
  }
}

export function saveData(store, data) {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ ...data, version: VERSION }));
    return true;
  } catch {
    return false; // quota exceeded / storage disabled
  }
}

export function summarize(txs) {
  let income = 0, expense = 0;
  for (const t of txs) (t.type === "income" ? (income += t.amount) : (expense += t.amount));
  income = round2(income); expense = round2(expense);
  const balance = round2(income - expense);
  const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 1000) / 10 : null;
  return { income, expense, balance, savingsRate };
}

export function byCategory(txs, type = "expense") {
  const m = {};
  for (const t of txs) if (t.type === type) m[t.category] = round2((m[t.category] || 0) + t.amount);
  return Object.entries(m).map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export function monthlySeries(txs, endMonth, count = 6) {
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(endMonth, i - (count - 1));
    return { month, ...summarize(txs.filter((t) => monthOf(t.date) === month)) };
  });
}

export function filterTransactions(txs, { type = "all", category = "all", query = "" } = {}) {
  const q = query.trim().toLowerCase();
  return txs
    .filter((t) => (type === "all" || t.type === type) && (category === "all" || t.category === category))
    .filter((t) => !q || t.note.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || String(t.amount).includes(q))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id.localeCompare(a.id)));
}

export function budgetStatus(budgets, txs) {
  const spent = Object.fromEntries(byCategory(txs).map((c) => [c.category, c.total]));
  return Object.entries(budgets)
    .map(([category, limit]) => {
      const s = spent[category] || 0;
      return { category, limit, spent: s, pct: Math.round((s / limit) * 100), over: s > limit };
    })
    .sort((a, b) => b.pct - a.pct);
}

// ---------- CSV ----------
const HEADER = ["date", "type", "category", "amount", "note"];

export function toCSV(txs) {
  const esc = (v) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = [...txs].sort((a, b) => (a.date < b.date ? -1 : 1)).map((t) => HEADER.map((h) => esc(t[h])).join(","));
  return [HEADER.join(","), ...rows].join("\n") + "\n";
}

export function parseCSVRows(text) {
  const rows = [];
  let row = [], cur = "", q = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cur += c;
  }
  if (q) throw new Error("CSV has an unterminated quoted field.");
  row.push(cur);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** Parse CSV text into valid transactions plus per-line error messages. */
export function fromCSV(text) {
  const rows = parseCSVRows(text);
  if (!rows.length) throw new Error("The CSV file is empty.");
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(HEADER.map((h) => [h, head.indexOf(h)]));
  const missing = HEADER.filter((h) => h !== "note" && idx[h] < 0);
  if (missing.length) throw new Error(`Missing CSV column(s): ${missing.join(", ")}. Expected: ${HEADER.join(",")}.`);
  const items = [], errors = [];
  rows.slice(1).forEach((r, i) => {
    const get = (h) => (idx[h] >= 0 ? (r[idx[h]] ?? "") : "");
    const { errors: e, value } = validateTransaction({
      date: get("date").trim(), type: get("type").trim().toLowerCase(),
      category: get("category"), amount: get("amount"), note: get("note"), id: undefined,
    });
    if (value) items.push(value);
    else errors.push(`Row ${i + 2}: ${Object.values(e).join(" ")}`);
  });
  return { items, errors };
}

/** Merge imported transactions, skipping exact duplicates (same date/type/category/amount/note). */
export function mergeTransactions(existing, incoming) {
  const key = (t) => [t.date, t.type, t.category, t.amount, t.note].join("|");
  const seen = new Set(existing.map(key));
  const added = [];
  for (const t of incoming) if (!seen.has(key(t))) { seen.add(key(t)); added.push(t); }
  return { merged: [...existing, ...added], added: added.length, skipped: incoming.length - added.length };
}

export const money = (n, cur = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
