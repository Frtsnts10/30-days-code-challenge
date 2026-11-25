#!/usr/bin/env bash
#
# Test suite for sysmon.sh - plain bash, no test framework needed.
# Run from anywhere:  bash tests/test_sysmon.sh

set -o pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../sysmon.sh"
FIX="$HERE/fixtures"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0
FAIL=0

if [[ -t 1 && -z ${NO_COLOR:-} ]]; then
    G=$'\033[32m'; R=$'\033[31m'; B=$'\033[1m'; N=$'\033[0m'
else
    G=""; R=""; B=""; N=""
fi

ok()   { PASS=$((PASS + 1)); printf '  %sPASS%s %s\n' "$G" "$N" "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  %sFAIL%s %s\n' "$R" "$N" "$1"; [[ -n ${2-} ]] && printf '       %s\n' "$2"; }

assert_eq() {   # name expected actual
    if [[ $2 == "$3" ]]; then ok "$1"; else fail "$1" "expected [$2] got [$3]"; fi
}

assert_contains() {   # name needle haystack
    if [[ $3 == *"$2"* ]]; then ok "$1"; else fail "$1" "missing [$2] in: ${3:0:300}"; fi
}

# Run the script as a subprocess (no colour, no prime delay).
run() { SYSMON_PRIME=0 NO_COLOR=1 bash "$SCRIPT" "$@"; }

# Load the functions into this shell without running main.
# shellcheck source=../sysmon.sh
source "$SCRIPT"
COLOR_MODE=never; setup_colors; GLYPHS=ascii; setup_glyphs

printf '%sUnit tests%s\n' "$B" "$N"

PROC_ROOT="$FIX/proc"
assert_eq "read_cpu_ticks parses aggregate cpu line" "95000 81000" "$(read_cpu_ticks)"
assert_eq "cpu_percent computes busy share of delta" "60.0" "$(cpu_percent 95000 81000 96000 81400)"
assert_eq "cpu_percent handles a zero delta" "0.0" "$(cpu_percent 100 50 100 50)"
assert_eq "cpu_percent clamps counter wrap" "0.0" "$(cpu_percent 200 50 100 50)"
assert_eq "read_meminfo uses MemAvailable" "16000000 12000000 2000000 500000" "$(read_meminfo)"
assert_eq "percent_of memory" "75.0" "$(percent_of 12000000 16000000)"
assert_eq "percent_of with zero total" "0.0" "$(percent_of 5 0)"

PROC_ROOT="$FIX/proc-legacy"
assert_eq "read_meminfo falls back without MemAvailable" "1000000 700000 0 0" "$(read_meminfo)"
PROC_ROOT="$FIX/proc"

printf 'cpu0 1 2 3\n' > "$TMP/badstat"
PROC_ROOT="$TMP"; cp "$TMP/badstat" "$TMP/stat"
if read_cpu_ticks >/dev/null; then fail "read_cpu_ticks rejects malformed stat"; else ok "read_cpu_ticks rejects malformed stat"; fi
PROC_ROOT="$FIX/proc"

assert_eq "level_of ok"   "ok"   "$(level_of 50 85)"
assert_eq "level_of warn at limit-10" "warn" "$(level_of 75 85)"
assert_eq "level_of crit at limit" "crit" "$(level_of 85 85)"
assert_eq "level_of disabled limit uses 90 for colour" "crit" "$(level_of 95 0)"

assert_eq "human_kb KB"  "512K"  "$(human_kb 512)"
assert_eq "human_kb MB"  "1.5M"  "$(human_kb 1536)"
assert_eq "human_kb GB"  "15.3G" "$(human_kb 16000000)"
assert_eq "format_duration days"  "3d 4h 1m" "$(format_duration 273690.42)"
assert_eq "format_duration minutes" "2m 5s" "$(format_duration 125)"
assert_eq "format_duration seconds" "9s" "$(format_duration 9)"
assert_eq "json_escape quotes, backslashes, tabs" 'a\"b\\c\td' "$(json_escape $'a"b\\c\td')"

bar=$(render_bar 50 20 "")
assert_eq "render_bar fills half" "##########----------" "$bar"
assert_eq "render_bar empty at 0%" "--------------------" "$(render_bar 0 20 "")"
assert_eq "render_bar full at 100%" "####################" "$(render_bar 100 20 "")"
assert_eq "short_mount keeps short paths" "/home" "$(short_mount /home)"
assert_eq "short_mount trims long paths" "...ach/outputs" "$(short_mount /mnt/attach/outputs)"

printf '\n%sAlert engine%s\n' "$B" "$N"
FAKE_NOW=1000
now_epoch() { printf '%s' "$FAKE_NOW"; }
OUTPUT=json   # keep add_recent silent
SUSTAIN=2; COOLDOWN=60; BELL=0
LOG_FILE="$TMP/alerts.log"; : > "$LOG_FILE"
EXEC_CMD=""
ALERT_TOTAL=0; A_STREAK=(); A_ACTIVE=(); A_LAST=(); RECENT_EVENTS=()

check_threshold cpu CPU 90.0 85
assert_eq "sustain=2: first breach does not alert" "0" "$ALERT_TOTAL"
check_threshold cpu CPU 91.0 85
assert_eq "sustain=2: second breach alerts" "1" "$ALERT_TOTAL"
FAKE_NOW=1030; check_threshold cpu CPU 92.0 85
assert_eq "cooldown suppresses repeat alert" "1" "$ALERT_TOTAL"
FAKE_NOW=1061; check_threshold cpu CPU 93.0 85
assert_eq "alert repeats after cooldown" "2" "$ALERT_TOTAL"
check_threshold cpu CPU 40.0 85
assert_eq "recovery does not count as alert" "2" "$ALERT_TOTAL"
log=$(cat "$LOG_FILE")
assert_contains "log has the first ALERT line" "[ALERT] CPU at 91.0% (limit 85%) on " "$log"
assert_contains "log marks repeated alert as still high" "still high" "$log"
assert_contains "log has RECOVERED line" "[RECOVERED] CPU back to 40.0% (limit 85%)" "$log"
check_threshold cpu CPU 99.0 0
assert_eq "limit 0 disables alerts" "2" "$ALERT_TOTAL"
SUSTAIN=1; check_threshold "disk:/data x" "Disk /data x" 95.0 90
assert_eq "disk keys with spaces and slashes work" "3" "$ALERT_TOTAL"

EXEC_CMD='printf "%s|%s|%s|%s|%s\n" "$SYSMON_EVENT" "$SYSMON_METRIC" "$SYSMON_VALUE" "$SYSMON_LIMIT" "$SYSMON_MESSAGE" >> "'"$TMP"'/hook.out"'
check_threshold mem Memory 97.5 80
hook=$(cat "$TMP/hook.out" 2>/dev/null)
assert_contains "--exec hook receives event env vars" "alert|mem|97.5|80|ALERT Memory at 97.5% (limit 80%)" "$hook"
EXEC_CMD='exit 3'
RECENT_EVENTS=()
check_threshold swap Swap 99.0 50
assert_contains "failing --exec hook is reported, not fatal" "--exec command failed" "${RECENT_EVENTS[*]}"
EXEC_CMD=""

printf '\n%sCLI tests%s\n' "$B" "$N"

out=$(run --help); assert_contains "--help prints usage" "USAGE" "$out"
out=$(run --version); assert_eq "--version" "sysmon.sh 1.0.0" "$out"

expect_error() {   # name expected_message args...
    local name=$1 msg=$2; shift 2
    local out code
    out=$(run "$@" 2>&1); code=$?
    if [[ $code -eq 1 && $out == *"$msg"* ]]; then ok "$name"; else fail "$name" "code=$code out=$out"; fi
}
expect_error "rejects cpu limit above 100" "--cpu expects a whole number from 0 to 100" --cpu 150
expect_error "rejects non-numeric mem limit" "expects a whole number from 0 to 100 (got 'abc')" -m abc
expect_error "rejects zero interval" "--interval expects a positive number" -i 0
expect_error "rejects negative interval" "--interval expects a positive number" -i -1
expect_error "rejects sustain 0" "--sustain expects a whole number of 1 or more" -s 0
expect_error "rejects unknown option" "unknown option '--bogus'" --bogus
expect_error "rejects missing value" "option --cpu needs a value" --cpu
expect_error "rejects positional args" "unexpected argument 'foo'" foo
expect_error "rejects missing --path" "--path '/no/such/dir' does not exist" -p /no/such/dir
expect_error "rejects unwritable log folder" "folder '/no/such' does not exist" -l /no/such/x.log
expect_error "rejects --quiet with --json" "cannot be combined" -q -j
expect_error "rejects bad --color" "--color expects auto, always or never" --color pink
out=$(SYSMON_PROC="$TMP/nowhere" run -1 2>&1); code=$?
[[ $code -eq 1 && $out == *"sysmon needs Linux"* ]] && ok "missing /proc explains Linux requirement" || fail "missing /proc explains Linux requirement" "code=$code out=$out"

out=$(run --cpu=70 --once --ascii -t 0 2>&1); code=$?
[[ $code -eq 0 || $code -eq 2 ]] && ok "--once runs against the real system (exit $code)" || fail "--once runs" "$out"
assert_contains "dashboard shows CPU row" "CPU" "$out"
assert_contains "dashboard shows DISKS section" "DISKS" "$out"
assert_contains "--key=value syntax works" "max  70%" "$out"
if [[ $out == *"TOP PROCESSES"* ]]; then fail "--top 0 hides processes"; else ok "--top 0 hides processes"; fi

json=$(SYSMON_PROC="$FIX/proc" run --json -p / -c 0 -m 70 -w 20 2>/dev/null); code=$?
assert_eq "--json exits 2 when a limit is crossed" "2" "$code"
if command -v python3 >/dev/null 2>&1; then
    parsed=$(printf '%s' "$json" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["memory"]["percent"], d["memory"]["over_limit"], d["swap"]["percent"], d["swap"]["over_limit"], d["cpu"]["cores"], d["cpu"]["load"][0], d["uptime_seconds"], d["disks"][0]["mount"], d["alerts_fired"])')
    assert_eq "--json is valid JSON with fixture values" "75.0 True 25.0 True 2 1.25 273690 / 2" "$parsed"
else
    assert_contains "--json contains memory percent" '"percent":75.0' "$json"
fi

out=$(SYSMON_PROC="$FIX/proc" run -q -n 2 -i 0.1 -m 70 -l "$TMP/q.log" 2>&1); code=$?
assert_eq "--quiet exits 2 after an alert" "2" "$code"
assert_contains "--quiet prints alert lines" "Memory 75.0% >= 70%" "$out"
assert_contains "--quiet prints session summary" "Session summary" "$out"
assert_contains "alert log written by CLI" "[ALERT] Memory at 75.0%" "$(cat "$TMP/q.log")"

out=$(SYSMON_PROC="$FIX/proc" run -n 2 -i 0.1 -c 0 -m 0 -d 0 -t 0 2>&1); code=$?
assert_eq "no alerts -> exit 0" "0" "$code"
assert_contains "multi-sample non-tty prints each sample" "sample 2" "$out"

out=$(SYSMON_PROC="$FIX/proc" run -1 --color always -m 70 -t 0 2>&1)
assert_contains "--color always emits ANSI codes" $'\033[31m' "$out"
out=$(SYSMON_PROC="$FIX/proc" run -1 -t 0 -m 70 2>&1)
if [[ $out == *$'\033['* ]]; then fail "NO_COLOR / pipe output is plain"; else ok "NO_COLOR / pipe output is plain"; fi

# Stop handling: a background job ignores SIGINT in scripts, so use SIGTERM
# (handled by the same trap as Ctrl+C).
SYSMON_PROC="$FIX/proc" SYSMON_PRIME=0 NO_COLOR=1 bash "$SCRIPT" -q -i 5 -c 0 -m 0 -d 0 > "$TMP/int.out" 2>&1 &
pid=$!
sleep 1
kill -TERM "$pid" 2>/dev/null
t0=$SECONDS; wait "$pid"; code=$?
(( SECONDS - t0 <= 2 )) && ok "stop does not wait for the full interval" || fail "stop does not wait for the full interval"
assert_eq "SIGTERM stops quickly and exits cleanly" "0" "$code"
assert_contains "SIGTERM prints summary" "Session summary" "$(cat "$TMP/int.out")"

printf '\n%s%d passed%s, %s%d failed%s\n' "$G" "$PASS" "$N" "$R" "$FAIL" "$N"
(( FAIL == 0 ))
