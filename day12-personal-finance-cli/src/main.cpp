// Personal Finance CLI - Day 12 / 30
// Interactive menu + scriptable subcommands. Data is kept in a plain TSV file.

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <map>
#include <string>
#include <vector>

#include "ledger.hpp"
#include "ui.hpp"

using namespace fin;
namespace fs = std::filesystem;

static const char* VERSION = "1.0.0";

static void usage() {
    std::cout << ui::bold("Personal Finance CLI") << " v" << VERSION << "\n\n"
              << "Usage:\n"
              << "  finance                          Start the interactive menu\n"
              << "  finance add -t <income|expense> -a <amount> [-c category] [-n note] [-d YYYY-MM-DD]\n"
              << "  finance list [-m YYYY-MM]        List transactions\n"
              << "  finance report [-m YYYY-MM]      Monthly summary (default: current month)\n"
              << "  finance overview                 Income vs expenses for every month\n"
              << "  finance delete <id>              Delete a transaction\n"
              << "  finance export <file.csv> [-m YYYY-MM]\n\n"
              << "Global options:\n"
              << "  -f, --file <path>   Data file (default: $FINANCE_FILE or ~/.finance-cli/transactions.tsv)\n"
              << "      --no-color      Disable colors\n"
              << "  -h, --help          Show this help\n"
              << "  -v, --version       Show version\n";
}

static std::string defaultDataFile() {
    if (const char* env = std::getenv("FINANCE_FILE"); env && *env) return env;
    const char* home = std::getenv("HOME");
    if (!home || !*home) home = std::getenv("USERPROFILE");
    fs::path base = (home && *home) ? fs::path(home) : fs::current_path();
    return (base / ".finance-cli" / "transactions.tsv").string();
}

static bool ensureParentDir(const std::string& file, std::string& err) {
    std::error_code ec;
    fs::path parent = fs::path(file).parent_path();
    if (parent.empty() || fs::exists(parent, ec)) return true;
    fs::create_directories(parent, ec);
    if (ec) { err = "Cannot create folder \"" + parent.string() + "\": " + ec.message(); return false; }
    return true;
}

struct App {
    std::string path;
    Ledger ledger;

    bool persist() {
        std::string err;
        if (!ensureParentDir(path, err) || !ledger.save(path, err)) { ui::error(err); return false; }
        return true;
    }
};

// ---------- scriptable commands ----------

static int cmdAdd(App& app, const std::map<std::string, std::string>& o) {
    auto get = [&](const char* k) { auto it = o.find(k); return it == o.end() ? std::string() : it->second; };
    Type type;
    if (!parseType(get("type"), type)) { ui::error("Missing/invalid --type (use income or expense)."); return 2; }
    long long cents; std::string err;
    if (!parseAmount(get("amount"), cents, err)) { ui::error(err); return 2; }
    std::string date = get("date").empty() ? todayDate() : get("date");
    if (!isValidDate(date)) { ui::error("Invalid date \"" + date + "\". Use YYYY-MM-DD."); return 2; }
    const auto& t = app.ledger.add(type, cents, titleCase(get("category")), get("note"), date);
    if (!app.persist()) return 1;
    ui::success("Saved #" + std::to_string(t.id) + ": " + typeName(t.type) + " " + formatMoney(t.cents) + " [" + t.category + "] on " + t.date);
    return 0;
}

static int cmdList(App& app, const std::string& month) {
    if (!month.empty() && !isValidMonth(month)) { ui::error("Invalid month \"" + month + "\". Use YYYY-MM."); return 2; }
    std::cout << ui::bold("Transactions \xE2\x80\x94 " + ui::monthLabel(month)) << "\n" << ui::renderTransactions(app.ledger.filter(month));
    return 0;
}

static std::string previousMonth(const std::string& m) {
    int y = std::stoi(m.substr(0, 4)), mo = std::stoi(m.substr(5, 2));
    if (--mo == 0) { mo = 12; --y; }
    char buf[32];
    std::snprintf(buf, sizeof buf, "%04d-%02d", y, mo);
    return buf;
}

static int cmdReport(App& app, std::string month) {
    if (month.empty()) month = todayDate().substr(0, 7);
    if (!isValidMonth(month)) { ui::error("Invalid month \"" + month + "\". Use YYYY-MM."); return 2; }
    Summary cur = app.ledger.summarize(month), prev = app.ledger.summarize(previousMonth(month));
    std::cout << ui::renderReport(cur, prev.count ? &prev : nullptr);
    return 0;
}

static int cmdDelete(App& app, const std::string& idText) {
    int id = 0;
    try { size_t n = 0; id = std::stoi(idText, &n); if (n != idText.size() || id < 1) throw 1; }
    catch (...) { ui::error("Invalid id \"" + idText + "\"."); return 2; }
    if (!app.ledger.remove(id)) { ui::error("No transaction with id " + std::to_string(id) + "."); return 1; }
    if (!app.persist()) return 1;
    ui::success("Deleted transaction #" + std::to_string(id));
    return 0;
}

static int cmdExport(App& app, const std::string& file, const std::string& month) {
    if (file.empty()) { ui::error("Usage: finance export <file.csv> [-m YYYY-MM]"); return 2; }
    if (!month.empty() && !isValidMonth(month)) { ui::error("Invalid month \"" + month + "\". Use YYYY-MM."); return 2; }
    std::string err;
    if (!app.ledger.exportCsv(file, month, err)) { ui::error(err); return 1; }
    ui::success("Exported " + std::to_string(app.ledger.filter(month).size()) + " transaction(s) to " + file);
    return 0;
}

// ---------- interactive mode ----------

static bool g_eof = false;

static std::string ask(const std::string& prompt, const std::string& def = "") {
    std::cout << ui::cyan("? ") << prompt << (def.empty() ? "" : ui::dim(" [" + def + "]")) << ": " << std::flush;
    std::string line;
    if (!std::getline(std::cin, line)) { g_eof = true; return def; }
    line = trim(line);
    return line.empty() ? def : line;
}

static void interactiveAdd(App& app) {
    Type type;
    while (true) {
        std::string t = ask("Type (i = income, e = expense)", "e");
        if (g_eof) return;
        if (t == "q") return;
        if (parseType(t, type)) break;
        ui::error("Please enter 'i' for income or 'e' for expense (q to cancel).");
    }
    long long cents;
    while (true) {
        std::string a = ask("Amount (e.g. 12.50)");
        if (g_eof || a == "q") return;
        std::string err;
        if (parseAmount(a, cents, err)) break;
        ui::error(err);
    }
    std::string cat = titleCase(ask("Category", type == Type::Income ? "Salary" : "Food"));
    if (g_eof) return;
    std::string note = ask("Note (optional)");
    if (g_eof) return;
    std::string date;
    while (true) {
        date = ask("Date", todayDate());
        if (g_eof) return;
        if (isValidDate(date)) break;
        ui::error("Invalid date. Use YYYY-MM-DD, e.g. " + todayDate() + ".");
    }
    const auto& t = app.ledger.add(type, cents, cat, note, date);
    if (app.persist()) ui::success("Saved #" + std::to_string(t.id) + ": " + typeName(t.type) + " " + formatMoney(t.cents) + " [" + t.category + "]");
}

static std::string askMonth(const std::string& def) {
    while (true) {
        std::string m = ask("Month (YYYY-MM, 'all' for everything)", def);
        if (g_eof) return def;
        if (m == "all") return "";
        if (isValidMonth(m)) return m;
        ui::error("Invalid month. Example: " + todayDate().substr(0, 7));
    }
}

static void interactive(App& app) {
    ui::banner("Personal Finance CLI  \xC2\xB7  Day 12 / 30");
    ui::info("Data file: " + app.path);
    while (!g_eof) {
        std::string thisMonth = todayDate().substr(0, 7);
        Summary s = app.ledger.summarize(thisMonth);
        std::cout << "\n" << ui::dim(ui::monthLabel(thisMonth) + ": ") << ui::green("+" + formatMoney(s.income)) << " "
                  << ui::red("-" + formatMoney(s.expense)) << " = "
                  << (s.balance() >= 0 ? ui::green(formatMoney(s.balance())) : ui::red(formatMoney(s.balance()))) << "\n"
                  << "  " << ui::bold("1") << ") Add transaction\n"
                  << "  " << ui::bold("2") << ") List transactions\n"
                  << "  " << ui::bold("3") << ") Monthly report\n"
                  << "  " << ui::bold("4") << ") Month overview\n"
                  << "  " << ui::bold("5") << ") Delete transaction\n"
                  << "  " << ui::bold("6") << ") Export to CSV\n"
                  << "  " << ui::bold("0") << ") Quit\n";
        std::string choice = ask("Choose");
        if (g_eof) break;
        std::cout << "\n";
        if (choice == "1") interactiveAdd(app);
        else if (choice == "2") { std::string m = askMonth(thisMonth); if (!g_eof) cmdList(app, m); }
        else if (choice == "3") {
            std::string m = askMonth(thisMonth);
            if (g_eof) break;
            if (m.empty()) std::cout << ui::renderReport(app.ledger.summarize(""), nullptr);
            else cmdReport(app, m);
        }
        else if (choice == "4") std::cout << ui::renderOverview(app.ledger);
        else if (choice == "5") {
            std::string id = ask("ID to delete");
            if (g_eof) break;
            if (const Transaction* t = app.ledger.find(std::atoi(id.c_str())); t && std::atoi(id.c_str()) > 0) {
                std::string yn = ask("Delete \"" + t->category + " " + formatMoney(t->cents) + " on " + t->date + "\"? (y/N)", "n");
                if (yn == "y" || yn == "Y") cmdDelete(app, id); else ui::info("Cancelled.");
            } else ui::error("No transaction with id \"" + id + "\".");
        }
        else if (choice == "6") {
            std::string file = ask("File name", "transactions.csv");
            if (g_eof) break;
            std::string m = askMonth("all");
            cmdExport(app, file, m);
        }
        else if (choice == "0" || choice == "q" || choice == "Q") break;
        else ui::error("Unknown option \"" + choice + "\". Enter a number from the menu.");
    }
    std::cout << "\n" << ui::dim("Goodbye! \xF0\x9F\x91\x8B") << "\n";
}

// ---------- arg parsing ----------

int main(int argc, char** argv) {
    std::vector<std::string> args(argv + 1, argv + argc);
    std::map<std::string, std::string> opt;
    std::vector<std::string> pos;
    bool noColor = false;

    static const std::map<std::string, std::string> shortNames = {
        {"-t", "type"}, {"-a", "amount"}, {"-c", "category"}, {"-n", "note"},
        {"-d", "date"}, {"-m", "month"}, {"-f", "file"}};
    static const std::vector<std::string> longNames = {"type", "amount", "category", "note", "date", "month", "file"};

    for (size_t i = 0; i < args.size(); ++i) {
        const std::string& a = args[i];
        if (a == "--no-color") { noColor = true; continue; }
        if (a == "-h" || a == "--help") opt["help"] = "1";
        else if (a == "-v" || a == "--version") opt["version"] = "1";
        else if (a.size() > 2 && a.rfind("--", 0) == 0) {
            std::string key = a.substr(2), val;
            size_t eq = key.find('=');
            bool hasVal = eq != std::string::npos;
            if (hasVal) { val = key.substr(eq + 1); key = key.substr(0, eq); }
            if (std::find(longNames.begin(), longNames.end(), key) == longNames.end()) {
                ui::setColor(false); ui::error("Unknown option --" + key + ". Try --help."); return 2;
            }
            if (!hasVal) {
                if (i + 1 >= args.size()) { ui::error("Option --" + key + " needs a value."); return 2; }
                val = args[++i];
            }
            opt[key] = val;
        } else if (shortNames.count(a)) {
            if (i + 1 >= args.size()) { ui::error("Option " + a + " needs a value."); return 2; }
            opt[shortNames.at(a)] = args[++i];
        } else if (a.size() > 1 && a[0] == '-' && !std::isdigit(static_cast<unsigned char>(a[1]))) {
            ui::error("Unknown option " + a + ". Try --help."); return 2;
        } else pos.push_back(a);
    }

    ui::setColor(ui::detectColor(noColor));
    if (opt.count("help")) { usage(); return 0; }
    if (opt.count("version")) { std::cout << "finance " << VERSION << "\n"; return 0; }

    App app;
    app.path = opt.count("file") ? opt["file"] : defaultDataFile();
    std::string err;
    if (!app.ledger.load(app.path, err)) { ui::error(err); return 1; }

    std::string cmd = pos.empty() ? "" : pos[0];
    std::string month = opt.count("month") ? opt["month"] : "";
    if (cmd.empty()) { interactive(app); return 0; }
    if (cmd == "add") return cmdAdd(app, opt);
    if (cmd == "list" || cmd == "ls") return cmdList(app, month);
    if (cmd == "report") return cmdReport(app, month);
    if (cmd == "overview") { std::cout << ui::renderOverview(app.ledger); return 0; }
    if (cmd == "delete" || cmd == "rm") return cmdDelete(app, pos.size() > 1 ? pos[1] : "");
    if (cmd == "export") return cmdExport(app, pos.size() > 1 ? pos[1] : "", month);
    ui::error("Unknown command \"" + cmd + "\". Try --help.");
    return 2;
}
