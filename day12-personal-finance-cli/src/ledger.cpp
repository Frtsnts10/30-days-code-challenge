#include "ledger.hpp"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>
#include <set>
#include <sstream>

namespace fin {

std::string trim(const std::string& s) {
    size_t a = 0, b = s.size();
    while (a < b && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
    while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
    return s.substr(a, b - a);
}

std::string titleCase(const std::string& s) {
    std::string out = trim(s);
    bool start = true;
    for (char& c : out) {
        unsigned char u = static_cast<unsigned char>(c);
        if (std::isspace(u)) { start = true; continue; }
        c = static_cast<char>(start ? std::toupper(u) : std::tolower(u));
        start = false;
    }
    return out;
}

std::string typeName(Type t) { return t == Type::Income ? "income" : "expense"; }

bool parseType(const std::string& s, Type& t) {
    std::string v;
    for (char c : trim(s)) v += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (v == "income" || v == "i" || v == "in") { t = Type::Income; return true; }
    if (v == "expense" || v == "e" || v == "out") { t = Type::Expense; return true; }
    return false;
}

// Accepts "12", "12.5", "12.50", "1,234.56", "1234,5" (comma decimal if no dot). Max 2 decimals.
bool parseAmount(const std::string& text, long long& cents, std::string& err) {
    std::string s = trim(text);
    if (s.empty()) { err = "Amount is empty."; return false; }
    if (s[0] == '-') { err = "Amount must be positive (choose income/expense for the direction)."; return false; }
    if (s[0] == '+') s.erase(0, 1);

    size_t dots = std::count(s.begin(), s.end(), '.');
    size_t commas = std::count(s.begin(), s.end(), ',');
    std::string norm;
    if (dots > 0 && commas > 0) {
        // Whichever comes last is the decimal separator.
        char dec = s.rfind('.') > s.rfind(',') ? '.' : ',';
        for (char c : s) {
            if (c == dec) norm += '.';
            else if (c != '.' && c != ',') norm += c;
            else continue;
        }
    } else if (commas == 1 && dots == 0) {
        size_t pos = s.find(',');
        // "1,234" is ambiguous; treat exactly 3 digits after a lone comma as thousands separator.
        if (s.size() - pos - 1 == 3 && pos > 0) { s.erase(pos, 1); norm = s; }
        else { s[pos] = '.'; norm = s; }
    } else if (commas > 1 && dots == 0) {
        for (char c : s) if (c != ',') norm += c;
    } else if (dots > 1) {
        err = "Invalid amount: \"" + text + "\"."; return false;
    } else {
        norm = s;
    }

    size_t dot = norm.find('.');
    std::string whole = dot == std::string::npos ? norm : norm.substr(0, dot);
    std::string frac = dot == std::string::npos ? "" : norm.substr(dot + 1);
    if (whole.empty() && frac.empty()) { err = "Invalid amount: \"" + text + "\"."; return false; }
    if (whole.empty()) whole = "0";
    for (char c : whole) if (!std::isdigit(static_cast<unsigned char>(c))) { err = "Invalid amount: \"" + text + "\"."; return false; }
    for (char c : frac) if (!std::isdigit(static_cast<unsigned char>(c))) { err = "Invalid amount: \"" + text + "\"."; return false; }
    if (frac.size() > 2) { err = "Use at most 2 decimal places."; return false; }
    if (whole.size() > 13) { err = "Amount is too large."; return false; }
    while (frac.size() < 2) frac += '0';
    long long v = std::stoll(whole) * 100 + std::stoll(frac);
    if (v <= 0) { err = "Amount must be greater than zero."; return false; }
    cents = v;
    return true;
}

std::string formatMoney(long long cents, bool withSign) {
    bool neg = cents < 0;
    unsigned long long a = static_cast<unsigned long long>(neg ? -cents : cents);
    std::string whole = std::to_string(a / 100);
    for (int i = static_cast<int>(whole.size()) - 3; i > 0; i -= 3) whole.insert(static_cast<size_t>(i), ",");
    char frac[4];
    std::snprintf(frac, sizeof frac, "%02d", static_cast<int>(a % 100));
    std::string out = whole + "." + frac;
    if (neg) return "-" + out;
    return withSign ? "+" + out : out;
}

static bool allDigits(const std::string& s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)) != 0; });
}

bool isValidMonth(const std::string& m) {
    if (m.size() != 7 || m[4] != '-') return false;
    if (!allDigits(m.substr(0, 4)) || !allDigits(m.substr(5, 2))) return false;
    int mo = std::stoi(m.substr(5, 2));
    return mo >= 1 && mo <= 12 && std::stoi(m.substr(0, 4)) >= 1900;
}

bool isValidDate(const std::string& d) {
    if (d.size() != 10 || d[7] != '-' || !isValidMonth(d.substr(0, 7))) return false;
    if (!allDigits(d.substr(8, 2))) return false;
    int y = std::stoi(d.substr(0, 4)), mo = std::stoi(d.substr(5, 2)), day = std::stoi(d.substr(8, 2));
    static const int dim[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    int max = dim[mo - 1];
    bool leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    if (mo == 2 && leap) max = 29;
    return day >= 1 && day <= max;
}

std::string todayDate() {
    std::time_t t = std::time(nullptr);
    std::tm tm{};
#ifdef _WIN32
    localtime_s(&tm, &t);
#else
    localtime_r(&t, &tm);
#endif
    char buf[16];
    std::strftime(buf, sizeof buf, "%Y-%m-%d", &tm);
    return buf;
}

// ---- persistence: TSV, one transaction per line ----
static std::string clean(const std::string& s) {
    std::string out;
    for (char c : s) out += (c == '\t' || c == '\n' || c == '\r') ? ' ' : c;
    return trim(out);
}

bool Ledger::load(const std::string& path, std::string& err) {
    items_.clear();
    nextId_ = 1;
    std::ifstream in(path);
    if (!in) return true;  // first run
    std::string line;
    int lineNo = 0;
    while (std::getline(in, line)) {
        ++lineNo;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (trim(line).empty() || line[0] == '#') continue;
        std::vector<std::string> f;
        std::stringstream ss(line);
        std::string cell;
        while (std::getline(ss, cell, '\t')) f.push_back(cell);
        if (!line.empty() && line.back() == '\t') f.push_back("");
        Transaction t;
        std::string e;
        bool ok = f.size() >= 5 && allDigits(f[0]) && isValidDate(f[1]) && parseType(f[2], t.type) &&
                  parseAmount(f[3], t.cents, e);
        if (!ok) {
            err = "Data file \"" + path + "\" is corrupted at line " + std::to_string(lineNo) +
                  ". Fix or remove that line.";
            items_.clear();
            return false;
        }
        t.id = std::stoi(f[0]);
        t.date = f[1];
        t.category = f[4];
        t.note = f.size() > 5 ? f[5] : "";
        nextId_ = std::max(nextId_, t.id + 1);
        items_.push_back(t);
    }
    return true;
}

bool Ledger::save(const std::string& path, std::string& err) const {
    std::string tmp = path + ".tmp";
    {
        std::ofstream out(tmp, std::ios::trunc);
        if (!out) { err = "Cannot write to \"" + tmp + "\". Check permissions and that the folder exists."; return false; }
        out << "# id\tdate\ttype\tamount\tcategory\tnote\n";
        for (const auto& t : items_) {
            std::string amt = formatMoney(static_cast<long long>(t.cents));
            amt.erase(std::remove(amt.begin(), amt.end(), ','), amt.end());
            out << t.id << '\t' << t.date << '\t' << typeName(t.type) << '\t' << amt << '\t' << clean(t.category)
                << '\t' << clean(t.note) << '\n';
        }
        if (!out) { err = "Failed while writing \"" + tmp + "\" (disk full?)."; return false; }
    }
    std::remove(path.c_str());  // rename() does not overwrite on Windows
    if (std::rename(tmp.c_str(), path.c_str()) != 0) { err = "Could not replace \"" + path + "\"."; return false; }
    return true;
}

const Transaction& Ledger::add(Type type, long long cents, std::string category, std::string note, std::string date) {
    Transaction t;
    t.id = nextId_++;
    t.type = type;
    t.cents = cents;
    t.category = category.empty() ? "General" : clean(category);
    t.note = clean(note);
    t.date = date;
    items_.push_back(std::move(t));
    return items_.back();
}

bool Ledger::remove(int id) {
    auto it = std::find_if(items_.begin(), items_.end(), [id](const Transaction& t) { return t.id == id; });
    if (it == items_.end()) return false;
    items_.erase(it);
    return true;
}

const Transaction* Ledger::find(int id) const {
    for (const auto& t : items_) if (t.id == id) return &t;
    return nullptr;
}

std::vector<Transaction> Ledger::filter(const std::string& month) const {
    std::vector<Transaction> out;
    for (const auto& t : items_)
        if (month.empty() || t.date.compare(0, 7, month) == 0) out.push_back(t);
    std::sort(out.begin(), out.end(), [](const Transaction& a, const Transaction& b) {
        return a.date != b.date ? a.date < b.date : a.id < b.id;
    });
    return out;
}

static std::vector<std::pair<std::string, long long>> sorted(const std::map<std::string, long long>& m) {
    std::vector<std::pair<std::string, long long>> v(m.begin(), m.end());
    std::sort(v.begin(), v.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    return v;
}

Summary Ledger::summarize(const std::string& month) const {
    Summary s;
    s.month = month;
    std::map<std::string, long long> exp, inc;
    for (const auto& t : filter(month)) {
        ++s.count;
        if (t.type == Type::Income) { s.income += t.cents; inc[t.category] += t.cents; }
        else { s.expense += t.cents; exp[t.category] += t.cents; }
    }
    s.expenseByCategory = sorted(exp);
    s.incomeByCategory = sorted(inc);
    return s;
}

std::vector<std::string> Ledger::months() const {
    std::set<std::string> m;
    for (const auto& t : items_) m.insert(t.date.substr(0, 7));
    return {m.begin(), m.end()};
}

static std::string csvField(const std::string& s) {
    if (s.find_first_of(",\"\n") == std::string::npos) return s;
    std::string o = "\"";
    for (char c : s) { if (c == '"') o += '"'; o += c; }
    return o + "\"";
}

bool Ledger::exportCsv(const std::string& path, const std::string& month, std::string& err) const {
    std::ofstream out(path, std::ios::trunc);
    if (!out) { err = "Cannot write to \"" + path + "\"."; return false; }
    out << "id,date,type,amount,category,note\n";
    for (const auto& t : filter(month)) {
        std::string amt = formatMoney(t.cents);
        amt.erase(std::remove(amt.begin(), amt.end(), ','), amt.end());
        out << t.id << ',' << t.date << ',' << typeName(t.type) << ',' << amt << ',' << csvField(t.category) << ','
            << csvField(t.note) << '\n';
    }
    if (!out) { err = "Failed while writing \"" + path + "\"."; return false; }
    return true;
}

}  // namespace fin
