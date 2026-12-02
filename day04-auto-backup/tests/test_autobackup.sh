#!/usr/bin/env bash
# Self-contained tests for autobackup.sh. Run: bash tests/test_autobackup.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AB="$HERE/autobackup.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0
check() { # description, command...
  local d="$1"; shift
  if "$@" >/dev/null 2>&1; then pass=$((pass+1)); printf '  ok   %s\n' "$d"; else fail=$((fail+1)); printf '  FAIL %s\n' "$d"; fi
}
count() { find "$1" -maxdepth 1 -name "$2" | wc -l | tr -d ' '; }
mk() { # create a fake old backup: name, days old
  touch "$3/$1"; touch -d "@$(( $(date +%s) - $2 * 86400 ))" "$3/$1"; }

SRC="$T/My Project"; mkdir -p "$SRC/sub/node_modules" "$SRC/.git"
echo hello > "$SRC/a.txt"; echo log > "$SRC/sub/x.log"; echo js > "$SRC/sub/node_modules/m.js"; echo g > "$SRC/.git/HEAD"
echo "== basic backup"
D="$T/bk"
"$AB" "$SRC" -d "$D" --no-color >/dev/null 2>&1; rc=$?
check "exit code 0" test $rc -eq 0
check "one zip created" test "$(count "$D" 'My_Project_*.zip')" -eq 1
check "no .part leftovers" test "$(count "$D" '.*.part')" -eq 0
check "archive passes unzip -t" unzip -tq "$D"/My_Project_*.zip
check "contains a.txt" bash -c "unzip -Z1 '$D'/My_Project_*.zip | grep -q 'a.txt'"

echo "== excludes"
D2="$T/bk2"; "$AB" "$SRC" -d "$D2" -x '*.log' -x 'node_modules/*' -x '.git/*' -q
check "log excluded" bash -c "! unzip -Z1 '$D2'/*.zip | grep -q 'x.log'"
check "node_modules excluded" bash -c "! unzip -Z1 '$D2'/*.zip | grep -q node_modules/m.js"
check ".git excluded" bash -c "! unzip -Z1 '$D2'/*.zip | grep -q '.git/HEAD'"
check "a.txt kept" bash -c "unzip -Z1 '$D2'/*.zip | grep -q a.txt"

echo "== dest inside source"
"$AB" "$SRC" -d "$SRC/backups" -q; "$AB" "$SRC" -d "$SRC/backups" -q
check "backup folder not nested in archive" bash -c "! unzip -Z1 \$(ls '$SRC'/backups/*.zip | tail -1) | grep -q backups"
rm -rf "$SRC/backups"

echo "== rotation"
D3="$T/bk3"; mkdir -p "$D3"
mk My_Project_20200101-000000.zip 30 "$D3"; mk My_Project_20200102-000000.zip 10 "$D3"
mk My_Project_20200103-000000.zip 8 "$D3";  mk My_Project_20200104-000000.zip 3 "$D3"
mk other_20200101-000000.zip 99 "$D3"; mk My_Project_notes.zip 99 "$D3"
"$AB" "$SRC" -d "$D3" -q
check "old (30,10,8 days) removed" test ! -e "$D3/My_Project_20200101-000000.zip" -a ! -e "$D3/My_Project_20200102-000000.zip" -a ! -e "$D3/My_Project_20200103-000000.zip"
check "3-day-old kept" test -e "$D3/My_Project_20200104-000000.zip"
check "other project's backup untouched" test -e "$D3/other_20200101-000000.zip"
check "non-matching file untouched" test -e "$D3/My_Project_notes.zip"

echo "== --keep-days 14 and dry-run"
D4="$T/bk4"; mkdir -p "$D4"; mk My_Project_20200101-000000.zip 20 "$D4"; mk My_Project_20200102-000000.zip 10 "$D4"
"$AB" "$SRC" -d "$D4" -k 14 --dry-run -q >/dev/null; "$AB" "$SRC" -d "$D4" -k 14 --dry-run >/dev/null
check "dry-run deletes nothing and creates nothing" test "$(count "$D4" '*.zip')" -eq 2
"$AB" "$SRC" -d "$D4" -k 14 -q
check "20-day-old removed with -k 14" test ! -e "$D4/My_Project_20200101-000000.zip"
check "10-day-old kept with -k 14" test -e "$D4/My_Project_20200102-000000.zip"

echo "== keep-days 0 disables rotation"
D5="$T/bk5"; mkdir -p "$D5"; mk My_Project_20190101-000000.zip 999 "$D5"
"$AB" "$SRC" -d "$D5" -k 0 -q
check "ancient backup kept" test -e "$D5/My_Project_20190101-000000.zip"

echo "== --keep-min protects newest"
D6="$T/bk6"; mkdir -p "$D6"; mk My_Project_20190101-000000.zip 50 "$D6"; mk My_Project_20190102-000000.zip 40 "$D6"
"$AB" "$SRC" -d "$D6" -k 7 -m 3 -q
check "with -m 3 nothing deleted (new + 2 old kept)" test "$(count "$D6" 'My_Project_*.zip')" -eq 3

echo "== list"
check "--list shows backups" bash -c "'$AB' '$SRC' -d '$D6' --list --no-color | grep -q 'My_Project_2019'"

echo "== custom name + log"
D7="$T/bk7"; "$AB" "$SRC" -d "$D7" -n 'weird name!' --log "$T/ab.log" -q
check "name sanitised" test "$(count "$D7" 'weird_name__*.zip')" -eq 1
check "log written" test -s "$T/ab.log"

echo "== single file source"
echo data > "$T/one.txt"; "$AB" "$T/one.txt" -d "$T/bk8" -q
check "file backup works" test "$(count "$T/bk8" 'one.txt_*.zip')" -eq 1

echo "== errors"
"$AB" "$T/nope" -d "$T/x" >/dev/null 2>&1; check "missing source -> exit 1" test $? -eq 1
"$AB" >/dev/null 2>&1; check "no args -> exit 2" test $? -eq 2
"$AB" "$SRC" -k abc >/dev/null 2>&1; check "bad --keep-days -> exit 2" test $? -eq 2
"$AB" "$SRC" --bogus >/dev/null 2>&1; check "unknown option -> exit 2" test $? -eq 2
"$AB" "$SRC" "$SRC" >/dev/null 2>&1; check "two sources -> exit 2" test $? -eq 2
"$AB" "$SRC" -d "$T/bk9" -x '*' >/dev/null 2>&1; check "exclude-everything handled gracefully (exit 1)" test $? -eq 1
check "help exits 0" "$AB" --help
check "version exits 0" "$AB" --version
mkdir -p "$T/empty"; "$AB" "$T/empty" -d "$T/bk10" -q; check "empty directory backs up" test "$(count "$T/bk10" 'empty_*.zip')" -eq 1

echo; echo "Passed: $pass  Failed: $fail"
[[ $fail -eq 0 ]]
