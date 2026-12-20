#!/usr/bin/env bash
# Portfolio Auto-Generator - Day 30 / 30
# Scans dayNN-* folders, reads each README and builds a static portfolio page.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="$SCRIPT_DIR/dist"
TITLE="30 Days Code Challenge"
REPO_URL="https://github.com/Frtsnts10/30-days-code-challenge"
QUIET=0

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; C=$'\e[36m'; B=$'\e[1m'; Z=$'\e[0m'
else G=""; Y=""; R=""; C=""; B=""; Z=""; fi
info() { [[ $QUIET -eq 1 ]] || printf '%s\n' "$*"; }
warn() { printf '%s⚠ %s%s\n' "$Y" "$*" "$Z" >&2; }
die()  { printf '%s✖ %s%s\n' "$R" "$*" "$Z" >&2; exit 1; }

usage() {
  cat <<USAGE
Usage: ./portfolio.sh [options]

Scan dayNN-* project folders and generate a static portfolio page.

Options:
  -r, --root DIR     repository root to scan   (default: parent of this script)
  -o, --out DIR      output directory          (default: ./dist)
  -t, --title TEXT   page title                (default: "$TITLE")
  -u, --url URL      repository URL for links  (default: $REPO_URL)
  -q, --quiet        only print errors
  -h, --help         show this help
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -r|--root)  [[ $# -ge 2 ]] || die "Missing value for $1"; REPO_ROOT="$2"; shift 2 ;;
    -o|--out)   [[ $# -ge 2 ]] || die "Missing value for $1"; OUT_DIR="$2"; shift 2 ;;
    -t|--title) [[ $# -ge 2 ]] || die "Missing value for $1"; TITLE="$2"; shift 2 ;;
    -u|--url)   [[ $# -ge 2 ]] || die "Missing value for $1"; REPO_URL="${2%/}"; shift 2 ;;
    -q|--quiet) QUIET=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *) usage >&2; die "Unknown option: $1" ;;
  esac
done

[[ -d "$REPO_ROOT" ]] || die "Root directory not found: $REPO_ROOT"
REPO_ROOT="$(cd "$REPO_ROOT" && pwd)"
mkdir -p "$OUT_DIR" 2>/dev/null || die "Cannot create output directory: $OUT_DIR"
[[ -w "$OUT_DIR" ]] || die "Output directory is not writable: $OUT_DIR"

shopt -u patsub_replacement 2>/dev/null || true
esc() { local s=$1; s=${s//&/\&amp;}; s=${s//</\&lt;}; s=${s//>/\&gt;}; s=${s//\"/\&quot;}; printf "%s" "$s"; }

# Strip markdown noise (bold, code ticks, links) from a one-line string.
plain() {
  sed -E 's/\[([^]]*)\]\([^)]*\)/\1/g; s/[*`_]{1,3}//g; s/^[[:space:]]+|[[:space:]]+$//g' <<<"$1"
}

# Stack for day $1 from the root README progress table (3rd column), if present.
table_stack() {
  local n=$1 f="$REPO_ROOT/README.md"
  [[ -f "$f" ]] || return 0
  awk -F'|' -v n="$n" '{ d=$2; gsub(/[[:space:]]/,"",d); if (d+0==n+0 && d ~ /^[0-9]+$/) { s=$4; gsub(/^[[:space:]]+|[[:space:]]+$/,"",s); print s; exit } }' "$f"
}

shopt -s nullglob
cards=""; count=0; skipped=0
for dir in "$REPO_ROOT"/day[0-9][0-9]-*/; do
  name="$(basename "$dir")"
  num="${name:3:2}"
  readme="$dir/README.md"
  if [[ ! -f "$readme" ]]; then warn "$name: no README.md, skipped"; skipped=$((skipped+1)); continue; fi

  h1="$(grep -m1 '^# ' "$readme" || true)"
  if [[ -z "$h1" ]]; then h1="# ${name#day??-}"; warn "$name: README has no title, using folder name"; fi
  emoji=""; title="${h1#\# }"
  # A leading emoji (non-ASCII first token) becomes the card icon.
  first="${title%% *}"
  if [[ "$first" =~ ^[^[:alnum:][:punct:]]+$ && "$title" == *" "* ]]; then emoji="$first"; title="${title#* }"; fi
  title="$(sed -E 's/[[:space:]]*(—|-|–)?[[:space:]]*Day [0-9]+ ?\/ ?30[[:space:]]*$//' <<<"$title")"
  title="$(plain "$title")"

  # Description: first paragraph line that is plain prose (not heading/quote/list/table/code/html).
  desc="$(awk 'BEGIN{c=0} /^```/{c=!c; next} c{next}
    /^[[:space:]]*$/ {if (d!="") exit; next}
    /^(#|>|-|\*|\||<|!|\[!|[0-9]+\.)/ {next}
    {d=d (d==""?"":" ") $0} END{print d}' "$readme")"
  desc="$(plain "$desc")"
  [[ -n "$desc" ]] || desc="No description available."
  (( ${#desc} > 220 )) && desc="${desc:0:217}..."

  stack="$(table_stack "$((10#$num))")"
  [[ -z "$stack" ]] && stack="$(grep -m1 -E '^> .*Day [0-9]+' "$readme" | awk -F'·' 'NF>1{print $2}' | sed -E 's/^[[:space:]]+|[[:space:]]+$//g' || true)"
  [[ -n "$stack" ]] || stack="—"
  stack="$(plain "$stack")"

  files="$(find "$dir" -type f -not -path '*/node_modules/*' -not -path '*/.git/*' | wc -l | tr -d ' ')"
  tags=""
  IFS='/' read -ra parts <<<"$stack"
  for t in "${parts[@]}"; do
    t="$(sed -E 's/^[[:space:]]+|[[:space:]]+$//g' <<<"$t")"
    [[ -n "$t" && "$t" != "—" ]] && tags+="<span class=\"tag\">$(esc "$t")</span>"
  done

  cards+="<article class=\"card\" data-search=\"$(esc "$(tr 'A-Z' 'a-z' <<<"$title $desc $stack")")\">
  <div class=\"top\"><span class=\"day\">Day $num</span><span class=\"icon\" aria-hidden=\"true\">$(esc "${emoji:-📦}")</span></div>
  <h2>$(esc "$title")</h2>
  <p>$(esc "$desc")</p>
  <div class=\"tags\">$tags</div>
  <div class=\"foot\"><span>$files files</span><a href=\"$(esc "$REPO_URL")/tree/master/$(esc "$name")\">View project →</a></div>
</article>
"
  count=$((count+1))
  info "  ${G}✔${Z} ${B}$name${Z} ${C}($stack)${Z}"
done

(( count > 0 )) || die "No dayNN-* projects with a README found in $REPO_ROOT"

pct=$(( count * 100 / 30 )); (( pct > 100 )) && pct=100
cat >"$OUT_DIR/index.html" <<HTML
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>$(esc "$TITLE")</title>
<meta name="description" content="Portfolio of $count projects built in the $(esc "$TITLE").">
<style>
:root{--bg:#f6f7fb;--fg:#161a23;--mut:#5d6578;--card:#fff;--bd:#e3e6ef;--ac:#5b5bf0;--ac2:#a855f7}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0d1017;--fg:#e8ebf3;--mut:#9aa3b8;--card:#161b26;--bd:#262d3d;--ac:#8b8bff;--ac2:#c084fc}}
:root[data-theme=dark]{--bg:#0d1017;--fg:#e8ebf3;--mut:#9aa3b8;--card:#161b26;--bd:#262d3d;--ac:#8b8bff;--ac2:#c084fc}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{padding:56px 16px 32px;text-align:center;background:linear-gradient(135deg,var(--ac),var(--ac2));color:#fff}
header h1{margin:0 0 8px;font-size:clamp(1.8rem,5vw,2.8rem)}header p{margin:0 auto;max-width:560px;opacity:.92}
.bar{max-width:420px;height:10px;margin:22px auto 6px;background:rgba(255,255,255,.3);border-radius:99px;overflow:hidden}
.bar i{display:block;height:100%;width:${pct}%;background:#fff;border-radius:99px}
.wrap{max-width:1100px;margin:0 auto;padding:24px 16px 56px}
.tools{display:flex;gap:10px;margin-bottom:22px}
input{flex:1;padding:12px 14px;border:1px solid var(--bd);border-radius:12px;background:var(--card);color:var(--fg);font:inherit}
button{padding:0 16px;border:1px solid var(--bd);border-radius:12px;background:var(--card);color:var(--fg);font:inherit;cursor:pointer}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.card{display:flex;flex-direction:column;padding:20px;background:var(--card);border:1px solid var(--bd);border-radius:16px;transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-3px);box-shadow:0 10px 28px rgba(0,0,0,.12)}
.top{display:flex;justify-content:space-between;align-items:center}.day{font-size:.78rem;font-weight:700;color:var(--ac);text-transform:uppercase;letter-spacing:.06em}.icon{font-size:1.6rem}
.card h2{margin:8px 0 6px;font-size:1.2rem}.card p{margin:0 0 12px;color:var(--mut);font-size:.94rem;flex:1}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}.tag{padding:2px 10px;border-radius:99px;background:var(--bg);border:1px solid var(--bd);font-size:.78rem}
.foot{display:flex;justify-content:space-between;align-items:center;font-size:.85rem;color:var(--mut)}.foot a{color:var(--ac);font-weight:600;text-decoration:none}
.empty{display:none;text-align:center;color:var(--mut);padding:40px 0}
footer{text-align:center;color:var(--mut);font-size:.85rem;padding-bottom:32px}footer a{color:var(--ac)}
</style>
</head>
<body>
<header>
  <h1>$(esc "$TITLE")</h1>
  <p>$count of 30 projects, one every day, across many languages.</p>
  <div class="bar" role="progressbar" aria-valuenow="$count" aria-valuemin="0" aria-valuemax="30"><i></i></div>
  <small>$count / 30 complete</small>
</header>
<main class="wrap">
  <div class="tools"><input id="q" type="search" placeholder="Search projects, languages, keywords…" aria-label="Search projects"><button id="t" type="button" aria-label="Toggle theme">🌓</button></div>
  <section class="grid" id="grid">
$cards  </section>
  <p class="empty" id="empty">No projects match your search.</p>
</main>
<footer>Generated by <code>portfolio.sh</code> · <a href="$(esc "$REPO_URL")">Source on GitHub</a></footer>
<script>
const q=document.getElementById('q'),cards=[...document.querySelectorAll('.card')],empty=document.getElementById('empty');
q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();let n=0;cards.forEach(c=>{const m=c.dataset.search.includes(v);c.style.display=m?'':'none';if(m)n++});empty.style.display=n?'none':'block'});
document.getElementById('t').addEventListener('click',()=>{const r=document.documentElement,d=r.dataset.theme==='dark'||(!r.dataset.theme&&matchMedia('(prefers-color-scheme:dark)').matches);r.dataset.theme=d?'light':'dark'});
</script>
</body>
</html>
HTML

info ""
info "${G}${B}Done:${Z} $count project(s) → $OUT_DIR/index.html${skipped:+ ($skipped skipped)}"
