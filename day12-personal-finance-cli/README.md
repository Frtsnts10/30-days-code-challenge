# 💰 Personal Finance CLI — Day 12 / 30

A fast, dependency-free **C++17** personal finance tracker for the terminal. Record income and expenses through an interactive menu (or scriptable sub-commands), then get a clean **monthly text report** with category bars, savings rate and month-over-month comparison. Data lives in a plain TSV file you fully own.

## ✨ Features

- Interactive menu **and** scriptable commands (`add`, `list`, `report`, `overview`, `delete`, `export`)
- Money stored as integer cents (no floating-point rounding errors); accepts `12`, `12.5`, `1,234.56`, `1.234,56`
- Monthly report: income, expenses, balance, savings rate, per-category bar charts, % change vs. previous month
- Month-by-month overview chart, CSV export (RFC-4180 quoting)
- Friendly errors: invalid amount/date/month, corrupted data file (points to the bad line), unwritable path
- Atomic saves (write temp file, then replace), colour output with `NO_COLOR` / `--no-color` support, UTF-8 safe tables

## 📦 Prerequisites

- A C++17 compiler (g++ ≥ 8, clang ≥ 7, or MSVC 2019+) and `make` (or compile manually, see below)

## 🔧 Install & build

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day12-personal-finance-cli
make            # builds ./finance
make test       # unit tests + end-to-end CLI tests
```

Without `make`: `g++ -std=c++17 -O2 -o finance src/*.cpp`

## ▶️ Usage

```bash
./finance                      # interactive menu
./finance add -t expense -a 45.5 -c food -n "Groceries" -d 2026-11-05
./finance list -m 2026-11
./finance report -m 2026-11    # default: current month
./finance overview
./finance delete 3
./finance export november.csv -m 2026-11
```

Options: `-t/--type`, `-a/--amount`, `-c/--category`, `-n/--note`, `-d/--date`, `-m/--month`, `-f/--file`, `--no-color`.
Data file: `--file`, else `$FINANCE_FILE`, else `~/.finance-cli/transactions.tsv`.

### Example output

```
$ ./finance report -m 2026-11
Report — November 2026
────────────────────────────────────────────────────────
  Income          3,000.00
  Expenses        1,265.50  +1165.5% vs prev. month
  Balance        +1,734.50
  Savings            57.8%  of income
  Entries                4

Expenses by category
  Rent             ███████████████████████░     1,200.00  94.8%
  Food             █░░░░░░░░░░░░░░░░░░░░░░░        45.50   3.6%
  Transport        █░░░░░░░░░░░░░░░░░░░░░░░        20.00   1.6%
```

```
$ ./finance list -m 2026-11
  ID  Date        Type             Amount  Category        Note
   1  2026-11-01  income        +3,000.00  Salary
   3  2026-11-05  expense          -45.50  Food            Groceries
```

Exit codes: `0` ok, `1` runtime/data error, `2` invalid input.

## 🗂️ Structure

```
day12-personal-finance-cli/
├── src/
│   ├── ledger.hpp / ledger.cpp   # model, parsing, storage, summaries, CSV
│   ├── ui.hpp / ui.cpp           # colours, tables, bar charts, reports
│   └── main.cpp                  # argument parsing + interactive menu
├── tests/
│   ├── test_ledger.cpp           # unit tests (no framework needed)
│   └── cli_test.sh               # end-to-end tests of the binary
├── Makefile
└── README.md
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
