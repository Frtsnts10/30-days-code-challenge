import { money } from "./lib.js";

export const PALETTE = ["#6366f1", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#ec4899", "#84cc16", "#8b5cf6", "#64748b"];

export function Donut({ data }) {
  const total = data.reduce((s, d) => s + d.total, 0);
  if (!total) return <p className="empty">No expenses this month.</p>;
  const r = 70, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 200 200" role="img" aria-label="Expenses by category" className="donut">
        <g transform="rotate(-90 100 100)">
          {data.map((d, i) => {
            const len = (d.total / total) * c;
            const el = (
              <circle key={d.category} cx="100" cy="100" r={r} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="28"
                strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset}>
                <title>{`${d.category}: ${money(d.total)}`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        </g>
        <text x="100" y="96" textAnchor="middle" className="donut-label">Spent</text>
        <text x="100" y="118" textAnchor="middle" className="donut-total">{money(total)}</text>
      </svg>
      <ul className="legend">
        {data.map((d, i) => (
          <li key={d.category}>
            <span className="dot" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="lg-name">{d.category}</span>
            <span className="lg-val">{Math.round((d.total / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + "k" : String(Math.round(n)));
const mlabel = (m) => new Date(m + "-01T00:00:00Z").toLocaleString("en-US", { month: "short", timeZone: "UTC" });

export function Bars({ series }) {
  const W = 420, H = 200, pad = { l: 38, r: 8, t: 10, b: 24 };
  const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const gw = iw / series.length, bw = Math.min(22, gw / 3);
  const y = (v) => pad.t + ih - (v / max) * ih;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Income and expenses per month" className="bars">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={pad.l} x2={W - pad.r} y1={y(max * f)} y2={y(max * f)} className="grid" />
          <text x={pad.l - 6} y={y(max * f) + 4} textAnchor="end" className="axis">{short(max * f)}</text>
        </g>
      ))}
      {series.map((s, i) => {
        const x = pad.l + gw * i + gw / 2;
        return (
          <g key={s.month}>
            <rect x={x - bw - 1} y={y(s.income)} width={bw} height={ih + pad.t - y(s.income)} rx="3" className="bar-income"><title>{`${s.month} income: ${money(s.income)}`}</title></rect>
            <rect x={x + 1} y={y(s.expense)} width={bw} height={ih + pad.t - y(s.expense)} rx="3" className="bar-expense"><title>{`${s.month} expenses: ${money(s.expense)}`}</title></rect>
            <text x={x} y={H - 6} textAnchor="middle" className="axis">{mlabel(s.month)}</text>
          </g>
        );
      })}
    </svg>
  );
}
