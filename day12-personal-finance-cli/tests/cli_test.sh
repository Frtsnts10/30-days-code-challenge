#!/bin/sh
# End-to-end tests of the compiled binary. Usage: sh tests/cli_test.sh ./finance
BIN="${1:-./finance}"
TMP="$(mktemp -d)"
export FINANCE_FILE="$TMP/data.tsv"
export NO_COLOR=1
pass=0; fail=0
check() { # name, condition-exit-code
  if [ "$2" -eq 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL: $1"; fi
}
has() { echo "$1" | grep -q -- "$2"; }

out=$($BIN add -t income -a 3000 -c salary -d 2026-11-01); check "add income" $?
out=$($BIN add -t expense -a 45.5 -c food -n "groceries" -d 2026-11-05); check "add expense" $?
$BIN add -t expense -a 1,200.00 -c rent -d 2026-11-02 >/dev/null; check "add rent" $?
$BIN add -t expense -a 10 -c food -d 2026-10-10 >/dev/null

out=$($BIN list -m 2026-11); has "$out" "groceries"; check "list shows note" $?
has "$out" "3 transaction"; check "list count" $?
out=$($BIN report -m 2026-11); has "$out" "November 2026"; check "report title" $?
has "$out" "1,245.50"; check "report expense total" $?
has "$out" "1,754.50"; check "report balance" $?
has "$out" "Rent"; check "report category" $?
out=$($BIN overview); has "$out" "2026-10"; check "overview" $?
$BIN export "$TMP/out.csv" -m 2026-11 >/dev/null; check "export" $?
[ "$(wc -l < "$TMP/out.csv")" -eq 4 ]; check "export rows" $?

$BIN add -t expense -a abc >/dev/null 2>&1; [ $? -eq 2 ]; check "bad amount exit 2" $?
$BIN add -t foo -a 5 >/dev/null 2>&1; [ $? -eq 2 ]; check "bad type exit 2" $?
$BIN add -t expense -a 5 -d 2026-02-30 >/dev/null 2>&1; [ $? -eq 2 ]; check "bad date exit 2" $?
$BIN report -m 2026-99 >/dev/null 2>&1; [ $? -eq 2 ]; check "bad month exit 2" $?
$BIN bogus >/dev/null 2>&1; [ $? -eq 2 ]; check "unknown command" $?
$BIN delete 999 >/dev/null 2>&1; [ $? -eq 1 ]; check "delete missing" $?
$BIN delete 2 >/dev/null; check "delete ok" $?
out=$($BIN list -m 2026-11); has "$out" "2 transaction"; check "count after delete" $?

# interactive mode via stdin: add expense then quit
out=$(printf '1\ne\n9.99\ncoffee\nlatte\n2026-11-09\n0\n' | $BIN); has "$out" "Saved #5"; check "interactive add" $?
# interactive handles EOF without hanging
printf '' | $BIN >/dev/null 2>&1; check "interactive EOF" $?
# interactive rejects bad input then recovers
out=$(printf '1\nx\ne\n-3\n5\n\n\n2026-13-45\n2026-11-10\n0\n' | $BIN 2>&1); has "$out" "Saved"; check "interactive retries" $?

# corrupted data file
echo "garbage line" > "$TMP/bad.tsv"
$BIN -f "$TMP/bad.tsv" list >/dev/null 2>&1; [ $? -eq 1 ]; check "corrupted file" $?

rm -rf "$TMP"
echo "CLI tests: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
