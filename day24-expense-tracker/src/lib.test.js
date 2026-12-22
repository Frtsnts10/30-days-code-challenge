import { describe, it, expect } from "vitest";
import * as L from "./lib.js";

const tx = (o) => ({ id: Math.random().toString(36), type: "expense", amount: 10, category: "Food", date: "2025-03-05", note: "", ...o });
const mem = (init) => { let v = init; return { getItem: () => v ?? null, setItem: (_, x) => { v = x; }, get: () => v }; };

describe("validation", () => {
  it("accepts and normalizes", () => {
    const { value } = L.validateTransaction({ type: "income", amount: "1,234.567", category: " Salary ", date: "2025-02-28", note: " hi " });
    expect(value).toMatchObject({ amount: 1234.57, category: "Salary", note: "hi" });
  });
  it("rejects bad input", () => {
    const { errors } = L.validateTransaction({ type: "x", amount: "-1", category: "", date: "2025-02-30", note: "n".repeat(201) });
    expect(Object.keys(errors).sort()).toEqual(["amount", "category", "date", "note", "type"]);
    expect(L.validateTransaction({ type: "expense", amount: "abc", category: "a", date: "2025-01-01" }).errors.amount).toBeTruthy();
    expect(L.validateTransaction({ type: "expense", amount: "", category: "a", date: "2025-01-01" }).errors.amount).toBeTruthy();
  });
});

describe("storage", () => {
  it("round-trips and tolerates corruption", () => {
    const s = mem(); const data = { ...L.emptyData(), transactions: [tx({ id: "a" })], budgets: { Food: 50 } };
    expect(L.saveData(s, data)).toBe(true);
    expect(JSON.parse(s.get()).version).toBe(1);
    expect(L.loadData(s)).toEqual(data);
    expect(L.loadData(mem("{not json"))).toEqual(L.emptyData());
    expect(L.loadData(mem("42"))).toEqual(L.emptyData());
  });
  it("drops invalid entries and duplicate ids", () => {
    const d = L.sanitizeData({ transactions: [tx({ id: "a" }), tx({ id: "a" }), { foo: 1 }, null, tx({ amount: -5 })], budgets: { Food: "20", Bad: -1, X: "z" } });
    expect(d.transactions).toHaveLength(1);
    expect(d.budgets).toEqual({ Food: 20 });
  });
  it("reports failed saves", () => {
    expect(L.saveData({ setItem() { throw new Error("quota"); } }, L.emptyData())).toBe(false);
  });
});

describe("aggregation", () => {
  const txs = [tx({ type: "income", amount: 1000, category: "Salary" }), tx({ amount: 0.1 }), tx({ amount: 0.2 }), tx({ amount: 300, category: "Housing", date: "2025-02-01" })];
  it("summarizes without float drift", () => {
    expect(L.summarize(txs)).toEqual({ income: 1000, expense: 300.3, balance: 699.7, savingsRate: 70 });
    expect(L.summarize([tx({})]).savingsRate).toBeNull();
  });
  it("groups by category", () => {
    expect(L.byCategory(txs)[0]).toEqual({ category: "Housing", total: 300 });
  });
  it("builds a monthly series across years", () => {
    const s = L.monthlySeries(txs, "2025-03", 4);
    expect(s.map((x) => x.month)).toEqual(["2024-12", "2025-01", "2025-02", "2025-03"]);
    expect(s[2].expense).toBe(300);
    expect(L.shiftMonth("2025-01", -1)).toBe("2024-12");
  });
  it("filters and searches", () => {
    const r = L.filterTransactions([tx({ id: "1", note: "Pizza night" }), tx({ id: "2", type: "income", category: "Gift" })], { query: "pizza" });
    expect(r.map((t) => t.id)).toEqual(["1"]);
    expect(L.filterTransactions(txs, { type: "income" })).toHaveLength(1);
  });
  it("computes budget status", () => {
    const [b] = L.budgetStatus({ Food: 0.25, Housing: 1000 }, txs.filter((t) => t.date.startsWith("2025-03")));
    expect(b).toMatchObject({ category: "Food", pct: 120, over: true });
  });
});

describe("CSV", () => {
  it("round-trips tricky fields", () => {
    const src = [tx({ note: 'He said "hi", ok\nnewline' }), tx({ type: "income", amount: 5.5, category: "Gift", date: "2025-01-02" })];
    const { items, errors } = L.fromCSV(L.toCSV(src));
    expect(errors).toEqual([]);
    expect(items.map(({ id, ...r }) => r)).toEqual(src.sort((a, b) => (a.date < b.date ? -1 : 1)).map(({ id, ...r }) => r));
  });
  it("reports bad rows and missing columns", () => {
    const { items, errors } = L.fromCSV("\uFEFFDate,Type,Category,Amount\r\n2025-01-01,expense,Food,5\r\nbad,expense,Food,5\r\n");
    expect(items).toHaveLength(1);
    expect(errors[0]).toMatch(/^Row 3/);
    expect(() => L.fromCSV("a,b\n1,2")).toThrow(/Missing CSV column/);
    expect(() => L.fromCSV("")).toThrow(/empty/);
    expect(() => L.fromCSV('date,type,category,amount\n"x')).toThrow(/unterminated/);
  });
  it("merge skips duplicates", () => {
    const a = tx({ id: "1" });
    expect(L.mergeTransactions([a], [tx({ id: "2" }), tx({ id: "3", amount: 99 })])).toMatchObject({ added: 1, skipped: 1 });
  });
});
