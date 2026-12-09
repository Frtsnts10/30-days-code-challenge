// Ledger: transaction model, parsing/validation helpers, persistence and reports.
#pragma once

#include <string>
#include <utility>
#include <vector>

namespace fin {

enum class Type { Income, Expense };

struct Transaction {
    int id = 0;
    std::string date;      // YYYY-MM-DD
    Type type = Type::Expense;
    long long cents = 0;   // always positive
    std::string category;
    std::string note;
};

struct Summary {
    std::string month;                                        // YYYY-MM
    long long income = 0;
    long long expense = 0;
    int count = 0;
    std::vector<std::pair<std::string, long long>> expenseByCategory;  // sorted desc
    std::vector<std::pair<std::string, long long>> incomeByCategory;   // sorted desc
    long long balance() const { return income - expense; }
};

// ---- helpers (pure, unit-tested) ----
bool parseAmount(const std::string& text, long long& cents, std::string& err);
std::string formatMoney(long long cents, bool withSign = false);
bool isValidDate(const std::string& date);
bool isValidMonth(const std::string& month);
std::string todayDate();
std::string trim(const std::string& s);
std::string titleCase(const std::string& s);
std::string typeName(Type t);
bool parseType(const std::string& s, Type& t);

class Ledger {
public:
    // Loads from file. A missing file is fine (empty ledger). Returns false and sets err on corruption/IO error.
    bool load(const std::string& path, std::string& err);
    bool save(const std::string& path, std::string& err) const;

    const Transaction& add(Type type, long long cents, std::string category, std::string note, std::string date);
    bool remove(int id);
    const Transaction* find(int id) const;

    // month empty => all transactions. Sorted by date then id.
    std::vector<Transaction> filter(const std::string& month) const;
    Summary summarize(const std::string& month) const;
    std::vector<std::string> months() const;  // distinct months, ascending
    size_t size() const { return items_.size(); }

    bool exportCsv(const std::string& path, const std::string& month, std::string& err) const;

private:
    std::vector<Transaction> items_;
    int nextId_ = 1;
};

}  // namespace fin
