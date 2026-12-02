#!/usr/bin/env bash
# autobackup.sh - zip a directory and rotate old backups (default: keep 7 days).
# Day 4 / 30 - 30 Days Code Challenge. License: MIT (see ../LICENSE).
set -u
set -o pipefail

VERSION="1.0.0"
PROG="$(basename "$0")"

# ---------- defaults ----------
SRC=""
DEST="./backups"
NAME=""
KEEP_DAYS=7
KEEP_MIN=1
DRY_RUN=0
VERIFY=1
LIST_ONLY=0
QUIET=0
LOG_FILE=""
EXCLUDES=()
USE_COLOR=1

# ---------- colours ----------
setup_colors() {
  if [[ $USE_COLOR -eq 1 && -t 1 && -z "${NO_COLOR:-}" ]]; then
    C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_DIM=$'\033[2m'
    C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_CYAN=$'\033[36m'
  else
    C_RESET=""; C_BOLD=""; C_DIM=""; C_RED=""; C_GREEN=""; C_YELLOW=""; C_CYAN=""
  fi
}

log_line() { # write a plain line to the log file, if any
  [[ -n "$LOG_FILE" ]] || return 0
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >>"$LOG_FILE" 2>/dev/null || true
}
info() { [[ $QUIET -eq 1 ]] || printf '%s\n' "$*"; }
ok()   { [[ $QUIET -eq 1 ]] || printf '%s✔%s %s\n' "$C_GREEN" "$C_RESET" "$*"; log_line "OK   $*"; }
warn() { printf '%s⚠%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; log_line "WARN $*"; }
die()  { printf '%s✖ Error:%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; log_line "ERR  $*"; exit "${2:-1}"; }

usage() {
  cat <<USAGE
Auto-Backup Directory ${VERSION}  (Day 4 / 30)

Usage: ${PROG} SOURCE [options]

Zips SOURCE into DEST/<name>_YYYYmmdd-HHMMSS.zip, verifies the archive and
deletes backups of the same name that are older than --keep-days.

Options:
  -d, --dest DIR        Where backups are stored (default: ./backups)
  -n, --name NAME       Archive name prefix (default: name of SOURCE)
  -k, --keep-days N     Delete backups older than N days (default: 7, 0 = never delete)
  -m, --keep-min N      Always keep at least the N newest backups (default: 1)
  -x, --exclude GLOB    Exclude files matching GLOB (repeatable), e.g. -x 'node_modules/*' -x '*.log'
      --no-verify       Skip the integrity test of the new archive
      --dry-run         Show what would happen without writing or deleting anything
      --list            List existing backups for SOURCE and exit
      --log FILE        Also append plain-text messages to FILE
  -q, --quiet           Only print errors (good for cron)
      --no-color        Disable colours (NO_COLOR is respected too)
  -h, --help            Show this help
  -V, --version         Show version

Exit codes: 0 success, 1 runtime error, 2 invalid usage.

Examples:
  ${PROG} ~/Documents
  ${PROG} ./project -d /mnt/usb/backups -k 14 -x 'node_modules/*' -x '.git/*'
  0 2 * * * ${PROG} -q ~/Documents -d ~/backups   # cron: every night at 02:00
USAGE
}

usage_error() { printf '%s✖ Error:%s %s\n' "$C_RED" "$C_RESET" "$1" >&2; printf "Try '%s --help'.\n" "$PROG" >&2; exit 2; }

# ---------- helpers ----------
human_size() { # bytes -> human readable
  awk -v b="$1" 'BEGIN{
    split("B KB MB GB TB", u, " "); i=1;
    while (b >= 1024 && i < 5) { b/=1024; i++ }
    if (i==1) printf "%d %s", b, u[i]; else printf "%.1f %s", b, u[i] }'
}
file_size()  { stat -c %s "$1" 2>/dev/null || stat -f %z "$1" 2>/dev/null || wc -c <"$1" | tr -d ' '; }
file_mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0; }
is_uint()    { [[ "$1" =~ ^[0-9]+$ ]]; }

# ---------- argument parsing ----------
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) setup_colors; usage; exit 0 ;;
    -V|--version) echo "${PROG} ${VERSION}"; exit 0 ;;
    -d|--dest)      [[ $# -ge 2 ]] || usage_error "$1 needs a value"; DEST="$2"; shift 2 ;;
    -n|--name)      [[ $# -ge 2 ]] || usage_error "$1 needs a value"; NAME="$2"; shift 2 ;;
    -k|--keep-days) [[ $# -ge 2 ]] || usage_error "$1 needs a value"; KEEP_DAYS="$2"; shift 2 ;;
    -m|--keep-min)  [[ $# -ge 2 ]] || usage_error "$1 needs a value"; KEEP_MIN="$2"; shift 2 ;;
    -x|--exclude)   [[ $# -ge 2 ]] || usage_error "$1 needs a value"; EXCLUDES+=("$2"); shift 2 ;;
    --log)          [[ $# -ge 2 ]] || usage_error "$1 needs a value"; LOG_FILE="$2"; shift 2 ;;
    --no-verify) VERIFY=0; shift ;;
    --dry-run)   DRY_RUN=1; shift ;;
    --list)      LIST_ONLY=1; shift ;;
    -q|--quiet)  QUIET=1; shift ;;
    --no-color)  USE_COLOR=0; shift ;;
    --) shift; if [[ $# -gt 0 ]]; then SRC="$1"; shift; fi ;;
    -*) setup_colors; usage_error "Unknown option: $1" ;;
    *)  if [[ -n "$SRC" ]]; then setup_colors; usage_error "Only one SOURCE is allowed (got '$SRC' and '$1')"; fi
        SRC="$1"; shift ;;
  esac
done
setup_colors

[[ -n "$SRC" ]] || usage_error "Missing SOURCE directory."
is_uint "$KEEP_DAYS" || usage_error "--keep-days must be a non-negative integer (got '$KEEP_DAYS')."
is_uint "$KEEP_MIN"  || usage_error "--keep-min must be a non-negative integer (got '$KEEP_MIN')."
[[ -n "$DEST" ]] || usage_error "--dest must not be empty."

if [[ $LIST_ONLY -eq 0 ]]; then
  command -v zip >/dev/null 2>&1 || die "'zip' is not installed. Install it first (e.g. sudo apt install zip)."
  if [[ $VERIFY -eq 1 ]]; then
    command -v unzip >/dev/null 2>&1 || die "'unzip' is needed for verification. Install it or use --no-verify."
  fi
fi

[[ -e "$SRC" ]] || die "Source does not exist: $SRC"
[[ -r "$SRC" ]] || die "Source is not readable: $SRC"
SRC_ABS="$(cd "$(dirname "$SRC")" 2>/dev/null && pwd -P)/$(basename "$SRC")" || die "Cannot resolve source path: $SRC"
[[ "$SRC" == "/" ]] && die "Refusing to back up the filesystem root."
SRC_PARENT="$(dirname "$SRC_ABS")"
SRC_BASE="$(basename "$SRC_ABS")"
[[ -n "$NAME" ]] || NAME="$SRC_BASE"
# keep file names safe
NAME="$(printf '%s' "$NAME" | tr -c 'A-Za-z0-9._-' '_')"
[[ -n "$NAME" ]] || die "Backup name is empty after sanitising."

# destination
if [[ ! -d "$DEST" ]]; then
  if [[ $LIST_ONLY -eq 1 ]]; then
    info "No backups yet (destination '$DEST' does not exist)."; exit 0
  fi
  if [[ $DRY_RUN -eq 0 ]]; then
    mkdir -p "$DEST" 2>/dev/null || die "Cannot create destination directory: $DEST"
  fi
fi
if [[ -d "$DEST" ]]; then
  DEST_ABS="$(cd "$DEST" && pwd -P)"
  [[ -w "$DEST" || $LIST_ONLY -eq 1 || $DRY_RUN -eq 1 ]] || die "Destination is not writable: $DEST"
else
  DEST_ABS="$(cd "$(dirname "$DEST")" 2>/dev/null && pwd -P)/$(basename "$DEST")"
fi
if [[ -n "$LOG_FILE" ]]; then
  touch "$LOG_FILE" 2>/dev/null || { LOG_FILE=""; warn "Cannot write the log file; continuing without it."; }
fi

# ---------- backup listing / rotation ----------
# Only files named exactly NAME_YYYYmmdd-HHMMSS.zip are ever touched.
list_backups() { # newest first
  local f
  shopt -s nullglob
  local files=("$DEST_ABS/${NAME}"_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9].zip)
  shopt -u nullglob
  [[ ${#files[@]} -gt 0 ]] || return 0
  for f in "${files[@]}"; do [[ -f "$f" ]] && printf '%s\n' "$f"; done | sort -r
}

if [[ $LIST_ONLY -eq 1 ]]; then
  mapfile -t BK < <(list_backups)
  if [[ ${#BK[@]} -eq 0 ]]; then info "No backups found for '$NAME' in $DEST_ABS."; exit 0; fi
  now=$(date +%s)
  printf '%s%-38s %10s %8s%s\n' "$C_BOLD" "BACKUP" "SIZE" "AGE" "$C_RESET"
  for f in "${BK[@]}"; do
    age=$(( (now - $(file_mtime "$f")) / 86400 ))
    printf '%-38s %10s %6sd\n' "$(basename "$f")" "$(human_size "$(file_size "$f")")" "$age"
  done
  info "${C_DIM}${#BK[@]} backup(s) in $DEST_ABS${C_RESET}"
  exit 0
fi

rotate() {
  local now cutoff idx=0 removed=0 freed=0 f mt sz
  if [[ $KEEP_DAYS -eq 0 ]]; then info "${C_DIM}Rotation disabled (--keep-days 0).${C_RESET}"; return 0; fi
  now=$(date +%s); cutoff=$(( now - KEEP_DAYS * 86400 ))
  local BK=()
  mapfile -t BK < <(list_backups)
  for f in "${BK[@]}"; do
    idx=$((idx + 1))
    [[ $idx -le $KEEP_MIN ]] && continue
    mt=$(file_mtime "$f")
    if [[ $mt -lt $cutoff ]]; then
      sz=$(file_size "$f")
      if [[ $DRY_RUN -eq 1 ]]; then
        info "${C_YELLOW}would delete${C_RESET} $(basename "$f") ($(human_size "$sz"), $(( (now - mt) / 86400 )) days old)"
      elif rm -f -- "$f"; then
        info "${C_YELLOW}🗑  deleted${C_RESET} $(basename "$f") ($(human_size "$sz"), $(( (now - mt) / 86400 )) days old)"
        log_line "ROTATE deleted $(basename "$f")"
        freed=$((freed + sz))
      else
        warn "Could not delete $f"; continue
      fi
      removed=$((removed + 1))
    fi
  done
  if [[ $removed -eq 0 ]]; then
    info "${C_DIM}Rotation: nothing older than ${KEEP_DAYS} days to delete.${C_RESET}"
  elif [[ $DRY_RUN -eq 1 ]]; then
    info "Rotation (dry run): $removed backup(s) would be removed."
  else
    ok "Rotation: removed $removed old backup(s), freed $(human_size "$freed")."
  fi
}

# ---------- create backup ----------
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$DEST_ABS/${NAME}_${STAMP}.zip"
TMP_OUT="$DEST_ABS/.${NAME}_${STAMP}.zip.part"

info "${C_BOLD}${C_CYAN}📦 Auto-Backup${C_RESET}  ${C_DIM}Day 4 / 30${C_RESET}"
info "   Source : $SRC_ABS"
info "   Target : $OUT"
info "   Keep   : ${KEEP_DAYS} day(s), at least ${KEEP_MIN} backup(s)"

ZIP_ARGS=()
for p in "${EXCLUDES[@]+"${EXCLUDES[@]}"}"; do
  ZIP_ARGS+=(-x "$p" "$SRC_BASE/$p" "$SRC_BASE/*/$p")
done
# Never let a backup swallow the backup folder itself.
case "$DEST_ABS/" in
  "$SRC_ABS"/*) rel="${DEST_ABS#"$SRC_ABS"/}"; ZIP_ARGS+=(-x "$SRC_BASE/$rel/*" "$SRC_BASE/$rel"); info "   ${C_DIM}Destination is inside the source; it is excluded automatically.${C_RESET}" ;;
esac

if [[ $DRY_RUN -eq 1 ]]; then
  info "${C_YELLOW}Dry run:${C_RESET} would create $(basename "$OUT")"
  rotate
  exit 0
fi

cleanup() { rm -f -- "$TMP_OUT" 2>/dev/null; }
trap cleanup EXIT
trap 'echo; warn "Interrupted - partial archive removed."; exit 130' INT TERM

START=$(date +%s)
ZIP_LOG="$(mktemp 2>/dev/null || echo "$DEST_ABS/.zip.log.$$")"
if ! ( cd "$SRC_PARENT" && zip -r -q -y "$TMP_OUT" "$SRC_BASE" "${ZIP_ARGS[@]+"${ZIP_ARGS[@]}"}" ) >"$ZIP_LOG" 2>&1; then
  rc=$?
  # zip exit 18 = some files unreadable but archive written; 12 = nothing to add
  if [[ $rc -eq 12 ]]; then rm -f "$ZIP_LOG"; die "Nothing to back up (everything was excluded or the source is empty)."; fi
  if [[ $rc -ne 18 ]]; then
    msg="$(head -n 3 "$ZIP_LOG" | tr '\n' ' ')"; rm -f "$ZIP_LOG"
    die "zip failed (exit $rc): $msg"
  fi
  warn "Some files could not be read and were skipped (zip exit 18)."
fi
rm -f "$ZIP_LOG"
[[ -s "$TMP_OUT" ]] || die "zip produced no archive."

if [[ $VERIFY -eq 1 ]]; then
  if ! unzip -tq "$TMP_OUT" >/dev/null 2>&1; then die "Integrity check FAILED - the archive was discarded."; fi
fi
mv -- "$TMP_OUT" "$OUT" || die "Could not move the finished archive into place."

ELAPSED=$(( $(date +%s) - START ))
ENTRIES="$(unzip -Z1 "$OUT" 2>/dev/null | grep -vc '/$' || true)"
ok "Created ${C_BOLD}$(basename "$OUT")${C_RESET} - $(human_size "$(file_size "$OUT")"), ${ENTRIES:-?} file(s), ${ELAPSED}s$([[ $VERIFY -eq 1 ]] && echo ', integrity verified')"

rotate
TOTAL="$(list_backups | wc -l | tr -d ' ')"
info "${C_DIM}${TOTAL} backup(s) now stored in $DEST_ABS${C_RESET}"
exit 0
