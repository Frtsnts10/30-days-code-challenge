#!/usr/bin/env bash
# Self-contained tests: builds a fake repo and checks the generated page.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0
ok() { if eval "$2"; then pass=$((pass+1)); echo "  ok   $1"; else fail=$((fail+1)); echo "  FAIL $1"; fi; }

mkdir -p "$T/r/day01-a" "$T/r/day02-b" "$T/r/day03-empty" "$T/r/day04-nohead"
cat >"$T/r/README.md" <<'M'
| Day | Project | Stack | Status |
|:---:|---|---|:---:|
| 01 | [A](day01-a) — x | Python | ✅ |
| 02 | [B](day02-b) — y | Go / Rust | ✅ |
M
printf '# 🗂️ Tool <A> — Day 1 / 30\n\n> **Day 1 / 30** · Python\n\nA **fast** [tool](x) & more.\n\n## F\n' >"$T/r/day01-a/README.md"
printf '# Beta — Day 2 / 30\n\n```\nnot this\n```\n\nSecond "project" text.\n' >"$T/r/day02-b/README.md"
printf 'no heading here\n\nJust prose.\n' >"$T/r/day04-nohead/README.md"

"$HERE/portfolio.sh" -q -r "$T/r" -o "$T/out" 2>"$T/err"; rc=$?
H="$T/out/index.html"
ok "exits 0" "[[ $rc -eq 0 ]]"
ok "page created" "[[ -s $H ]]"
ok "3 cards (folder without README skipped)" "[[ \$(grep -c '<article' $H) -eq 3 ]]"
ok "html escaped" "grep -q 'Tool &lt;A&gt;' $H"
ok "description cleaned" "grep -q '<p>A fast tool &amp; more.</p>' $H"
ok "code block ignored" "grep -q 'Second &quot;project&quot; text.' $H"
ok "stack tags from table" "grep -q '<span class=\"tag\">Rust</span>' $H"
ok "emoji icon" "grep -q '🗂️' $H"
ok "link to folder" "grep -q 'tree/master/day02-b' $H"
ok "warning for missing README" "grep -q 'day03-empty' $T/err"
"$HERE/portfolio.sh" -q -r "$T/none" -o "$T/o2" 2>/dev/null; ok "bad root fails" "[[ \$? -ne 0 ]]"
mkdir "$T/e"; "$HERE/portfolio.sh" -q -r "$T/e" -o "$T/o3" 2>/dev/null; ok "empty repo fails" "[[ \$? -ne 0 ]]"
"$HERE/portfolio.sh" --bogus >/dev/null 2>&1; ok "unknown option fails" "[[ \$? -ne 0 ]]"
echo "$pass passed, $fail failed"; [[ $fail -eq 0 ]]
