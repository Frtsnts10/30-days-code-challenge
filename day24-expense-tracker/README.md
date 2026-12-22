# 💸 Expense Tracker Dashboard — Day 24 / 30

A responsive expense tracker built with React + Vite. Track income and expenses, set monthly budgets per category, see where your money goes in SVG charts, and move data in and out with CSV and JSON. Everything is stored locally in your browser (LocalStorage) — no server, no account.

## Features

- Add / edit / delete transactions (income or expense, amount, category, date, note) with inline validation
- Month selector (‹ / picker / ›) and summary cards: income, expenses, balance, savings rate
- Charts (hand-rolled SVG, zero chart dependencies): expense donut by category and income-vs-expense bars for the last 6 months
- Search and filter by text, type and category
- Monthly budget per category with progress bars (green → amber at 80% → red when over)
- CSV export (current month or everything), CSV import (duplicates skipped, bad rows reported), JSON backup / restore
- Dark mode (remembers your choice, follows the OS by default), responsive down to phone widths
- Versioned LocalStorage data; corrupted or invalid stored data is ignored instead of crashing the app

## Prerequisites

- Node.js 18+ and npm

## Clone & install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day24-expense-tracker
npm install
```

## Run

```bash
npm run dev       # development server at http://localhost:5173
npm run build     # production build into dist/
npm run preview   # serve the production build at http://localhost:4173
npm test          # unit tests (vitest)
```

### Example

Import this CSV with the **CSV ↑** button (columns: `date,type,category,amount,note`; `note` is optional):

```csv
date,type,category,amount,note
2026-12-01,income,Salary,3000,Monthly salary
2026-12-02,expense,Housing,950,Rent
2026-12-11,expense,Food,284.50,"Groceries, weekly"
```

Result: a toast says `Imported 3 transaction(s).`, the cards show Income `$3,000.00`, Expenses `$1,234.50`, Balance `$1,765.50`, Savings rate `58.9%` for December 2026, and the donut shows Housing 77% / Food 23%. Importing the same file again reports `3 duplicate(s) skipped`. A file with missing columns shows `Missing CSV column(s): … Expected: date,type,category,amount,note.`

Data format of the **Backup** file (`version` allows future migrations):

```json
{ "version": 1, "transactions": [{ "id": "…", "type": "expense", "amount": 12.34, "category": "Food", "date": "2026-12-22", "note": "Coffee" }], "budgets": { "Food": 300 } }
```

## Folder structure

```
day24-expense-tracker/
├── index.html
├── package.json
├── vite.config.js
├── src/
│   ├── main.jsx        # entry point
│   ├── App.jsx         # dashboard UI, forms, import/export
│   ├── Charts.jsx      # SVG donut + bar chart
│   ├── lib.js          # pure logic: validation, storage, aggregation, CSV
│   ├── lib.test.js     # vitest unit tests
│   └── styles.css      # theming (light/dark) and responsive layout
└── README.md
```

## License

MIT — see [../LICENSE](../LICENSE).
