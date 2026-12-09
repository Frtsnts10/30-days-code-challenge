#include "ui.hpp"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <sstream>

#ifdef _WIN32
#include <io.h>
#include <windows.h>
#define ISATTY _isatty
#define FILENO _fileno
#else
#include <unistd.h>
#define ISATTY isatty
#define FILENO fileno
#endif

namespace fin::ui {

static bool g_color = false;

void setColor(bool enabled) { g_color = enabled; }
bool colorEnabled() { return g_color; }

bool detectColor(bool forceOff) {
    if (forceOff || std::getenv("NO_COLOR") != nullptr) return false;
    if (!ISATTY(FILENO(stdout))) return false;
#ifdef _WIN32
    HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD mode = 0;
    if (h == INVALID_HANDLE_VALUE || !GetConsoleMode(h, &mode)) return false;
    SetConsoleOutputCP(CP_UTF8);
    return SetConsoleMode(h, mode | 0x0004);  // ENABLE_VIRTUAL_TERMINAL_PROCESSING
#else
    const char* term = std::getenv("TERM");
    return !(term && std::string(term) == "dumb");
#endif
}

std::string paint(const std::string& text, const char* code) {
    return g_color ? std::string("\033[") + code + "m" + text + "\033[0m" : text;
}
std::string bold(const std::string& s) { return paint(s, "1"); }
std::string dim(const std::string& s) { return paint(s, "2"); }
std::string green(const std::string& s) { return paint(s, "32"); }
std::string red(const std::string& s) { return paint(s, "31"); }
std::string cyan(const std::string& s) { return paint(s, "36"); }
std::string yellow(const std::string& s) { return paint(s, "33"); }

size_t displayWidth(const std::string& s) {
    size_t n = 0;
    for (unsigned char c : s) if ((c & 0xC0) != 0x80) ++n;
    return n;
}

std::string fit(const std::string& s, size_t width) {
    if (displayWidth(s) <= width) return s;
    if (width == 0) return "";
    std::string out;
    size_t n = 0;
    for (size_t i = 0; i < s.size();) {
        size_t len = 1;
        unsigned char c = static_cast<unsigned char>(s[i]);
        if (c >= 0xF0) len = 4; else if (c >= 0xE0) len = 3; else if (c >= 0xC0) len = 2;
        if (n + 1 >= width) break;
        out += s.substr(i, len);
        i += len;
        ++n;
    }
    return out + "\xE2\x80\xA6";
}

std::string repeat(const std::string& unit, size_t n) {
    std::string o;
    for (size_t i = 0; i < n; ++i) o += unit;
    return o;
}
std::string padRight(const std::string& s, size_t w) {
    size_t d = displayWidth(s);
    return d >= w ? s : s + std::string(w - d, ' ');
}
std::string padLeft(const std::string& s, size_t w) {
    size_t d = displayWidth(s);
    return d >= w ? s : std::string(w - d, ' ') + s;
}

std::string bar(double fraction, size_t width) {
    fraction = std::max(0.0, std::min(1.0, fraction));
    size_t full = static_cast<size_t>(fraction * static_cast<double>(width) + 0.5);
    if (fraction > 0 && full == 0) full = 1;
    return repeat("\xE2\x96\x88", full) + repeat("\xE2\x96\x91", width - full);
}

std::string monthLabel(const std::string& m) {
    static const char* names[] = {"January", "February", "March", "April", "May", "June", "July",
                                  "August", "September", "October", "November", "December"};
    if (!isValidMonth(m)) return m.empty() ? "All time" : m;
    return std::string(names[std::stoi(m.substr(5, 2)) - 1]) + " " + m.substr(0, 4);
}

void banner(const std::string& title) {
    size_t w = std::max<size_t>(displayWidth(title) + 4, 40);
    std::cout << cyan("\xE2\x95\xAD" + repeat("\xE2\x94\x80", w) + "\xE2\x95\xAE") << "\n"
              << cyan("\xE2\x94\x82") << bold(padRight("  " + title, w)) << cyan("\xE2\x94\x82") << "\n"
              << cyan("\xE2\x95\xB0" + repeat("\xE2\x94\x80", w) + "\xE2\x95\xAF") << "\n";
}
void success(const std::string& m) { std::cout << green("\xE2\x9C\x94 ") << m << "\n"; }
void error(const std::string& m) { std::cerr << red("\xE2\x9C\x96 " + m) << "\n"; }
void info(const std::string& m) { std::cout << cyan("\xE2\x84\xB9 ") << m << "\n"; }

std::string renderTransactions(const std::vector<Transaction>& rows) {
    if (rows.empty()) return dim("  No transactions found.") + "\n";
    const size_t wId = 4, wDate = 10, wType = 7, wAmt = 14, wCat = 14, wNote = 28;
    std::ostringstream o;
    o << bold(padLeft("ID", wId) + "  " + padRight("Date", wDate) + "  " + padRight("Type", wType) + "  " +
              padLeft("Amount", wAmt) + "  " + padRight("Category", wCat) + "  Note")
      << "\n"
      << dim(repeat("\xE2\x94\x80", wId + wDate + wType + wAmt + wCat + wNote + 10)) << "\n";
    long long inc = 0, exp = 0;
    for (const auto& t : rows) {
        bool isInc = t.type == Type::Income;
        (isInc ? inc : exp) += t.cents;
        std::string amt = padLeft((isInc ? "+" : "-") + formatMoney(t.cents), wAmt);
        o << padLeft(std::to_string(t.id), wId) << "  " << t.date << "  "
          << (isInc ? green(padRight("income", wType)) : red(padRight("expense", wType))) << "  "
          << (isInc ? green(amt) : red(amt)) << "  " << padRight(fit(t.category, wCat), wCat) << "  "
          << dim(fit(t.note, wNote)) << "\n";
    }
    o << dim(repeat("\xE2\x94\x80", wId + wDate + wType + wAmt + wCat + wNote + 10)) << "\n"
      << "  " << rows.size() << " transaction(s)   " << green("in " + formatMoney(inc)) << "   "
      << red("out " + formatMoney(exp)) << "   net "
      << (inc >= exp ? green(formatMoney(inc - exp, true)) : red(formatMoney(inc - exp))) << "\n";
    return o.str();
}

static std::string delta(long long now, long long before, bool higherIsGood) {
    if (before == 0) return "";
    double pct = (static_cast<double>(now) - static_cast<double>(before)) * 100.0 / static_cast<double>(before);
    char buf[32];
    std::snprintf(buf, sizeof buf, "%+.1f%%", pct);
    bool good = higherIsGood ? pct >= 0 : pct <= 0;
    return "  " + (good ? green(buf) : red(buf)) + dim(" vs prev. month");
}

static void categoryBlock(std::ostringstream& o, const std::string& title,
                          const std::vector<std::pair<std::string, long long>>& cats, long long total, bool isExpense) {
    o << "\n" << bold(title) << "\n";
    if (cats.empty()) { o << dim("  (none)") << "\n"; return; }
    for (const auto& [name, cents] : cats) {
        double frac = total ? static_cast<double>(cents) / static_cast<double>(total) : 0;
        char pct[16];
        std::snprintf(pct, sizeof pct, "%5.1f%%", frac * 100);
        std::string b = bar(frac, 24);
        o << "  " << padRight(fit(name, 16), 16) << " " << (isExpense ? red(b) : green(b)) << " "
          << padLeft(formatMoney(cents), 12) << " " << dim(pct) << "\n";
    }
}

std::string renderReport(const Summary& s, const Summary* prev) {
    std::ostringstream o;
    o << bold("Report \xE2\x80\x94 " + monthLabel(s.month)) << "\n"
      << dim(repeat("\xE2\x94\x80", 56)) << "\n";
    if (s.count == 0) {
        o << dim("  No transactions recorded for this period.") << "\n";
        return o.str();
    }
    o << "  Income    " << green(padLeft(formatMoney(s.income), 14)) << (prev ? delta(s.income, prev->income, true) : "") << "\n"
      << "  Expenses  " << red(padLeft(formatMoney(s.expense), 14)) << (prev ? delta(s.expense, prev->expense, false) : "") << "\n"
      << "  Balance   " << (s.balance() >= 0 ? green(padLeft(formatMoney(s.balance(), true), 14)) : red(padLeft(formatMoney(s.balance()), 14))) << "\n";
    if (s.income > 0) {
        double rate = static_cast<double>(s.income - s.expense) * 100.0 / static_cast<double>(s.income);
        char buf[48];
        std::snprintf(buf, sizeof buf, "%.1f%%", rate);
        o << "  Savings   " << padLeft(buf, 14) << dim("  of income") << "\n";
    }
    o << "  Entries   " << padLeft(std::to_string(s.count), 14) << "\n";
    categoryBlock(o, "Expenses by category", s.expenseByCategory, s.expense, true);
    categoryBlock(o, "Income by category", s.incomeByCategory, s.income, false);
    if (s.balance() < 0) o << "\n" << yellow("  \xE2\x9A\xA0 You spent more than you earned in this period.") << "\n";
    return o.str();
}

std::string renderOverview(const Ledger& ledger) {
    std::ostringstream o;
    auto months = ledger.months();
    if (months.empty()) return dim("  No data yet. Add your first transaction!") + "\n";
    long long maxv = 1;
    std::vector<Summary> sums;
    for (const auto& m : months) {
        sums.push_back(ledger.summarize(m));
        maxv = std::max({maxv, sums.back().income, sums.back().expense});
    }
    o << bold("Month overview") << "\n";
    for (const auto& s : sums) {
        o << "  " << padRight(s.month, 8) << green(bar(static_cast<double>(s.income) / static_cast<double>(maxv), 16)) << " "
          << padLeft(formatMoney(s.income), 12) << "\n"
          << "  " << padRight("", 8) << red(bar(static_cast<double>(s.expense) / static_cast<double>(maxv), 16)) << " "
          << padLeft(formatMoney(s.expense), 12) << "\n";
    }
    return o.str();
}

}  // namespace fin::ui
