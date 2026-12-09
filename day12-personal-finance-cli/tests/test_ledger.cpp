// Minimal dependency-free unit tests for ledger.cpp.
#include <cstdio>
#include <fstream>
#include <iostream>

#include "ledger.hpp"
#include "ui.hpp"

using namespace fin;

static int g_pass = 0, g_fail = 0;
#define CHECK(cond)                                                              \
    do {                                                                         \
        if (cond) ++g_pass;                                                      \
        else { ++g_fail; std::cerr << "FAIL line " << __LINE__ << ": " #cond "\n"; } \
    } while (0)

static long long amt(const std::string& s, bool* ok = nullptr) {
    long long c = 0; std::string e;
    bool r = parseAmount(s, c, e);
    if (ok) *ok = r;
    return r ? c : -1;
}

int main() {
    // amounts
    CHECK(amt("12") == 1200);
    CHECK(amt("12.5") == 1250);
    CHECK(amt("0.99") == 99);
    CHECK(amt(".5") == 50);
    CHECK(amt("1,234.56") == 123456);
    CHECK(amt("1.234,56") == 123456);
    CHECK(amt("12,5") == 1250);
    CHECK(amt("1,234") == 123400);
    CHECK(amt(" 7 ") == 700);
    bool ok;
    amt("", &ok); CHECK(!ok);
    amt("abc", &ok); CHECK(!ok);
    amt("-5", &ok); CHECK(!ok);
    amt("0", &ok); CHECK(!ok);
    amt("1.2.3", &ok); CHECK(!ok);
    amt("12.345", &ok); CHECK(!ok);
    amt("1e5", &ok); CHECK(!ok);

    // formatting
    CHECK(formatMoney(0) == "0.00");
    CHECK(formatMoney(5) == "0.05");
    CHECK(formatMoney(123456789) == "1,234,567.89");
    CHECK(formatMoney(-2500) == "-25.00");
    CHECK(formatMoney(2500, true) == "+25.00");

    // dates
    CHECK(isValidDate("2024-02-29"));
    CHECK(!isValidDate("2023-02-29"));
    CHECK(!isValidDate("2026-13-01"));
    CHECK(!isValidDate("2026-04-31"));
    CHECK(!isValidDate("26-04-01"));
    CHECK(!isValidDate("2026/04/01"));
    CHECK(isValidMonth("2026-12"));
    CHECK(!isValidMonth("2026-00"));
    CHECK(isValidDate(todayDate()));

    // helpers
    CHECK(titleCase("  fOOD and drinks ") == "Food And Drinks");
    Type t;
    CHECK(parseType("I", t) && t == Type::Income);
    CHECK(parseType("expense", t) && t == Type::Expense);
    CHECK(!parseType("x", t));

    // ledger + summary
    Ledger l;
    l.add(Type::Income, 300000, "Salary", "", "2026-11-01");
    l.add(Type::Expense, 12550, "Food", "lunch", "2026-11-03");
    l.add(Type::Expense, 50000, "Rent", "a\tb\nc", "2026-11-02");
    l.add(Type::Expense, 2000, "Food", "", "2026-12-01");
    CHECK(l.size() == 4);
    Summary s = l.summarize("2026-11");
    CHECK(s.income == 300000 && s.expense == 62550 && s.balance() == 237450 && s.count == 3);
    CHECK(s.expenseByCategory.size() == 2 && s.expenseByCategory[0].first == "Rent");
    CHECK(l.summarize("").count == 4);
    CHECK(l.summarize("2025-01").count == 0);
    CHECK(l.months().size() == 2);
    auto rows = l.filter("2026-11");
    CHECK(rows.size() == 3 && rows[0].date == "2026-11-01" && rows[2].date == "2026-11-03");
    CHECK(l.remove(2) && !l.remove(2) && l.size() == 3 && l.find(2) == nullptr);

    // persistence round trip
    std::string path = "test_ledger_tmp.tsv", err;
    CHECK(l.save(path, err));
    Ledger l2;
    CHECK(l2.load(path, err));
    CHECK(l2.size() == 3);
    CHECK(l2.summarize("").expense == l.summarize("").expense);
    const Transaction& n = l2.add(Type::Income, 100, "", "", "2026-12-02");
    CHECK(n.id == 5 && n.category == "General");  // ids are never reused beyond max
    CHECK(l2.find(3) && l2.find(3)->note == "a b c");

    // CSV export with quoting
    l2.add(Type::Expense, 100, "Misc", "say \"hi\", ok", "2026-12-03");
    CHECK(l2.exportCsv("test_ledger_tmp.csv", "2026-12", err));
    std::ifstream csv("test_ledger_tmp.csv");
    std::string all((std::istreambuf_iterator<char>(csv)), std::istreambuf_iterator<char>());
    CHECK(all.find("\"say \"\"hi\"\", ok\"") != std::string::npos);
    CHECK(all.rfind("id,date,type,amount,category,note", 0) == 0);

    // corrupted file
    { std::ofstream bad(path); bad << "1\t2026-11-01\texpense\tNOPE\tx\ty\n"; }
    Ledger l3;
    CHECK(!l3.load(path, err) && err.find("line 1") != std::string::npos);
    // missing file is fine
    CHECK(l3.load("definitely_missing_file.tsv", err) && l3.size() == 0);
    // unwritable path
    CHECK(!l.save("/nonexistent_dir_xyz/file.tsv", err));

    // ui helpers
    CHECK(ui::displayWidth("h\xC3\xA9llo") == 5);
    CHECK(ui::fit("abcdefgh", 5) == "abcd\xE2\x80\xA6");
    CHECK(ui::bar(0.5, 10) == ui::repeat("\xE2\x96\x88", 5) + ui::repeat("\xE2\x96\x91", 5));
    CHECK(ui::monthLabel("2026-12") == "December 2026");

    std::remove(path.c_str());
    std::remove("test_ledger_tmp.csv");
    std::printf("%d passed, %d failed\n", g_pass, g_fail);
    return g_fail == 0 ? 0 : 1;
}
