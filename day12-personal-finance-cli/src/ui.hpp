// Terminal rendering helpers: colors, tables, bar charts, reports.
#pragma once

#include <string>
#include <vector>

#include "ledger.hpp"

namespace fin::ui {

void setColor(bool enabled);
bool colorEnabled();
bool detectColor(bool forceOff);

std::string paint(const std::string& text, const char* code);
std::string bold(const std::string& s);
std::string dim(const std::string& s);
std::string green(const std::string& s);
std::string red(const std::string& s);
std::string cyan(const std::string& s);
std::string yellow(const std::string& s);

size_t displayWidth(const std::string& s);              // counts UTF-8 code points
std::string fit(const std::string& s, size_t width);     // truncate with "…" if too long
std::string padRight(const std::string& s, size_t width);
std::string padLeft(const std::string& s, size_t width);
std::string repeat(const std::string& unit, size_t n);
std::string bar(double fraction, size_t width);          // █ and ░
std::string monthLabel(const std::string& month);        // 2026-12 -> December 2026

void banner(const std::string& title);
void success(const std::string& msg);
void error(const std::string& msg);
void info(const std::string& msg);

std::string renderTransactions(const std::vector<Transaction>& rows);
std::string renderReport(const Summary& s, const Summary* previous);
std::string renderOverview(const Ledger& ledger);

}  // namespace fin::ui
