#!/usr/bin/env bash
#
# sysmon.sh - System Monitor & Alert
# Day 2 / 30 of the 30 Days Code Challenge
#
# A dependency-free, colourful terminal dashboard for CPU, memory, swap and
# disk usage on Linux (and WSL), with configurable thresholds and alerts:
# terminal bell, alert log file, desktop notifications and custom hook commands.
#
# Run `./sysmon.sh --help` for usage.

set -o pipefail

readonly SYSMON_VERSION="1.0.0"

PROC_ROOT="${SYSMON_PROC:-/proc}"
PRIME_DELAY="${SYSMON_PRIME:-0.5}"

# ----------------------------------------------------------------------------
# Defaults
# ----------------------------------------------------------------------------
INTERVAL=2
COUNT=0
CPU_LIMIT=85
MEM_LIMIT=85
SWAP_LIMIT=0
DISK_LIMIT=90
SUSTAIN=1
COOLDOWN=300
TOP_N=5
LOG_FILE=""
EXEC_CMD=""
NOTIFY=0
BELL=1
COLOR_MODE="auto"
GLYPHS="auto"
OUTPUT="dashboard"          # dashboard | quiet | json
DISK_PATHS=()

# Runtime state
declare -A A_STREAK=() A_ACTIVE=() A_LAST=() A_OVER=()
declare -i ALERT_TOTAL=0 SAMPLE=0
RECENT_EVENTS=()
WARNINGS=()
LIVE=0
START_TS=0
PEAK_CPU="0.0"
PEAK_MEM="0.0"
HOST_NAME="${HOSTNAME:-$(uname -n 2>/dev/null || echo localhost)}"
KERNEL="$(uname -sr 2>/dev/null || echo Linux)"

# ----------------------------------------------------------------------------
# Output helpers
# ----------------------------------------------------------------------------
setup_colors() {
    local use=0
    case $COLOR_MODE in
        always) use=1 ;;
        never)  use=0 ;;
        *)      [[ -t 1 && -z ${NO_COLOR:-} ]] && use=1 ;;
    esac
    if (( use )); then
        C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_DIM=$'\033[2m'
        C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
        C_BLUE=$'\033[34m'; C_MAGENTA=$'\033[35m'; C_CYAN=$'\033[36m'
        C_GREY=$'\033[90m'
    else
        C_RESET=""; C_BOLD=""; C_DIM=""; C_RED=""; C_GREEN=""; C_YELLOW=""
        C_BLUE=""; C_MAGENTA=""; C_CYAN=""; C_GREY=""
    fi
}

setup_glyphs() {
    local utf=0
    case $GLYPHS in
        ascii)   utf=0 ;;
        unicode) utf=1 ;;
        *)
            local loc="${LC_ALL:-${LC_CTYPE:-${LANG:-}}}"
            [[ ${loc^^} == *UTF-8* || ${loc^^} == *UTF8* ]] && utf=1
            ;;
    esac
    if (( utf )); then
        G_FULL="█"; G_EMPTY="░"; G_UP="▲"; G_DOWN="▼"; G_RULE="─"; G_DOT="·"
        G_BOLT="⚡"; G_FLAG="⚑"; G_GE="≥"; G_ERR="✖"; G_WARN="!"
    else
        G_FULL="#"; G_EMPTY="-"; G_UP="^"; G_DOWN="v"; G_RULE="-"; G_DOT="|"
        G_BOLT="*"; G_FLAG="max"; G_GE=">="; G_ERR="x"; G_WARN="!"
    fi
}

err_color() { [[ -t 2 && -z ${NO_COLOR:-} && $COLOR_MODE != never ]] && printf '%s' "$1"; }

die() {
    printf '%ssysmon: %s%s\n' "$(err_color $'\033[31m')" "$*" "$(err_color $'\033[0m')" >&2
    printf "Run 'sysmon.sh --help' for usage.\n" >&2
    exit 1
}

warn() {
    WARNINGS+=("$*")
    printf '%ssysmon: warning: %s%s\n' "$(err_color $'\033[33m')" "$*" "$(err_color $'\033[0m')" >&2
}

usage() {
    cat <<'EOF'
sysmon.sh - System Monitor & Alert (Day 2 / 30)

A colourful live dashboard for CPU, memory, swap and disk usage, with alerts
when a value crosses its threshold.

USAGE
  ./sysmon.sh [options]

SAMPLING
  -i, --interval SEC    Seconds between samples (decimals allowed)   [2]
  -n, --count N         Stop after N samples (0 = run until Ctrl+C) [0]
  -1, --once            Take a single sample and exit (same as -n 1)

THRESHOLDS (percent, 0 disables alerts for that metric)
  -c, --cpu PCT         CPU usage limit                              [85]
  -m, --mem PCT         Memory usage limit                           [85]
  -w, --swap PCT        Swap usage limit                             [0]
  -d, --disk PCT        Disk usage limit (applies to every mount)    [90]
  -p, --path PATH       Only watch the filesystem holding PATH (repeatable)

ALERTING
  -s, --sustain N       Alert only after N consecutive samples over the limit [1]
      --cooldown SEC    Seconds before repeating an alert for the same metric [300]
  -l, --log FILE        Append alert/recovery events to FILE
  -x, --exec CMD        Run CMD on every alert/recovery (see ENVIRONMENT)
      --notify          Desktop notification via notify-send
      --no-bell         Do not ring the terminal bell on alerts

OUTPUT
  -t, --top N           Show the N busiest processes (0 hides them)   [5]
  -q, --quiet           No dashboard; print only alert/recovery events
  -j, --json            Print one sample as JSON and exit
      --color WHEN      auto | always | never                        [auto]
      --no-color        Same as --color never (NO_COLOR is honoured too)
      --ascii           Use plain ASCII bars instead of Unicode blocks
  -h, --help            Show this help
  -V, --version         Show the version

ENVIRONMENT (available to --exec commands)
  SYSMON_EVENT    alert | recover
  SYSMON_METRIC   cpu | mem | swap | disk:<mount>
  SYSMON_LABEL    Human readable metric name
  SYSMON_VALUE    Current value in percent
  SYSMON_LIMIT    Configured limit in percent
  SYSMON_HOST     Host name
  SYSMON_MESSAGE  Ready-to-send one line message

EXIT STATUS
  0  finished, no alert fired      1  usage or system error
  2  finished, at least one alert fired (handy for cron / CI)

EXAMPLES
  ./sysmon.sh                              # live dashboard, default limits
  ./sysmon.sh -c 70 -m 80 -d 85 -i 1       # stricter limits, 1 s refresh
  ./sysmon.sh -q -s 3 -l ~/sysmon.log      # headless, alert after 3 hits
  ./sysmon.sh -1 -j | jq .cpu.percent      # one JSON sample for scripts
  ./sysmon.sh -x 'curl -fsS -d "$SYSMON_MESSAGE" ntfy.sh/my-topic'
EOF
}

# ----------------------------------------------------------------------------
# Validation helpers
# ----------------------------------------------------------------------------
is_uint()   { [[ $1 =~ ^[0-9]+$ ]]; }
is_number() { [[ $1 =~ ^[0-9]+([.][0-9]+)?$ ]]; }

check_pct() {   # option value
    is_uint "$2" && (( 10#$2 <= 100 )) \
        || die "$1 expects a whole number from 0 to 100 (got '$2')"
}

require_value() {   # option remaining_arg_count
    (( $2 >= 2 )) || die "option $1 needs a value"
}

parse_args() {
    while (( $# )); do
        if [[ $1 == --*=* ]]; then
            set -- "${1%%=*}" "${1#*=}" "${@:2}"
        fi
        case $1 in
            -i|--interval) require_value "$1" $#; INTERVAL=$2; shift 2 ;;
            -n|--count)    require_value "$1" $#; COUNT=$2; shift 2 ;;
            -1|--once)     COUNT=1; shift ;;
            -c|--cpu)      require_value "$1" $#; check_pct "$1" "$2"; CPU_LIMIT=$((10#$2)); shift 2 ;;
            -m|--mem)      require_value "$1" $#; check_pct "$1" "$2"; MEM_LIMIT=$((10#$2)); shift 2 ;;
            -w|--swap)     require_value "$1" $#; check_pct "$1" "$2"; SWAP_LIMIT=$((10#$2)); shift 2 ;;
            -d|--disk)     require_value "$1" $#; check_pct "$1" "$2"; DISK_LIMIT=$((10#$2)); shift 2 ;;
            -p|--path)     require_value "$1" $#; DISK_PATHS+=("$2"); shift 2 ;;
            -s|--sustain)  require_value "$1" $#; SUSTAIN=$2; shift 2 ;;
            --cooldown)    require_value "$1" $#; COOLDOWN=$2; shift 2 ;;
            -l|--log)      require_value "$1" $#; LOG_FILE=$2; shift 2 ;;
            -x|--exec)     require_value "$1" $#; EXEC_CMD=$2; shift 2 ;;
            --notify)      NOTIFY=1; shift ;;
            --no-bell)     BELL=0; shift ;;
            -t|--top)      require_value "$1" $#; TOP_N=$2; shift 2 ;;
            -q|--quiet)    [[ $OUTPUT == json ]] && die "--quiet and --json cannot be combined"
                           OUTPUT=quiet; shift ;;
            -j|--json)     [[ $OUTPUT == quiet ]] && die "--quiet and --json cannot be combined"
                           OUTPUT=json; shift ;;
            --color)       require_value "$1" $#
                           [[ $2 =~ ^(auto|always|never)$ ]] || die "--color expects auto, always or never (got '$2')"
                           COLOR_MODE=$2; shift 2 ;;
            --no-color)    COLOR_MODE=never; shift ;;
            --ascii)       GLYPHS=ascii; shift ;;
            -h|--help)     usage; exit 0 ;;
            -V|--version)  echo "sysmon.sh $SYSMON_VERSION"; exit 0 ;;
            --)            shift; (( $# )) && die "unexpected argument '$1'"; break ;;
            -*)            die "unknown option '$1'" ;;
            *)             die "unexpected argument '$1' (this tool takes options only)" ;;
        esac
    done

    is_number "$INTERVAL" && awk -v v="$INTERVAL" 'BEGIN{exit !(v>0)}' \
        || die "--interval expects a positive number of seconds (got '$INTERVAL')"
    is_uint "$COUNT"    || die "--count expects a whole number (got '$COUNT')"
    COUNT=$((10#$COUNT))
    is_uint "$SUSTAIN" && (( 10#$SUSTAIN >= 1 )) || die "--sustain expects a whole number of 1 or more (got '$SUSTAIN')"
    SUSTAIN=$((10#$SUSTAIN))
    is_uint "$COOLDOWN" || die "--cooldown expects a whole number of seconds (got '$COOLDOWN')"
    COOLDOWN=$((10#$COOLDOWN))
    is_uint "$TOP_N" && (( 10#$TOP_N <= 50 )) || die "--top expects a whole number from 0 to 50 (got '$TOP_N')"
    TOP_N=$((10#$TOP_N))

    local p
    for p in "${DISK_PATHS[@]}"; do
        [[ -e $p ]] || die "--path '$p' does not exist"
    done

    if [[ -n $LOG_FILE ]]; then
        local dir; dir=$(dirname -- "$LOG_FILE")
        [[ -d $dir ]] || die "cannot write log file '$LOG_FILE': folder '$dir' does not exist"
        { : >> "$LOG_FILE"; } 2>/dev/null || die "cannot write log file '$LOG_FILE' (permission denied?)"
    fi

    if [[ $OUTPUT == json ]]; then
        COUNT=1
        BELL=0
    fi
}

check_platform() {
    (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2) )) \
        || die "bash 4.2 or newer is required (you have $BASH_VERSION)"
    [[ -r $PROC_ROOT/stat && -r $PROC_ROOT/meminfo ]] \
        || die "cannot read $PROC_ROOT/stat and $PROC_ROOT/meminfo - sysmon needs Linux (or WSL on Windows)"
    command -v awk >/dev/null 2>&1 || die "awk is required but was not found"
    command -v df  >/dev/null 2>&1 || die "df is required but was not found"
    if (( NOTIFY )) && ! command -v notify-send >/dev/null 2>&1; then
        warn "notify-send not found - desktop notifications are disabled (install libnotify-bin)"
        NOTIFY=0
    fi
}

# ----------------------------------------------------------------------------
# Metric collection
# ----------------------------------------------------------------------------
now_epoch() { printf '%(%s)T' -1; }

# Prints "<total_ticks> <idle_ticks>" from the aggregate cpu line.
read_cpu_ticks() {
    local label user nice system idle iowait irq softirq steal _rest
    read -r label user nice system idle iowait irq softirq steal _rest < "$PROC_ROOT/stat" || return 1
    [[ $label == cpu ]] && is_uint "${user:-x}" && is_uint "${idle:-x}" || return 1
    local idle_all=$(( idle + ${iowait:-0} ))
    local total=$(( user + nice + system + idle + ${iowait:-0} + ${irq:-0} + ${softirq:-0} + ${steal:-0} ))
    printf '%s %s\n' "$total" "$idle_all"
}

# cpu_percent prev_total prev_idle cur_total cur_idle
cpu_percent() {
    awk -v pt="$1" -v pi="$2" -v ct="$3" -v ci="$4" 'BEGIN {
        dt = ct - pt; di = ci - pi
        if (dt <= 0) { printf "0.0"; exit }
        p = (dt - di) * 100 / dt
        if (p < 0) p = 0; if (p > 100) p = 100
        printf "%.1f", p
    }'
}

# Prints "<mem_total_kb> <mem_used_kb> <swap_total_kb> <swap_used_kb>".
read_meminfo() {
    awk '
        /^MemTotal:/     { t = $2 }
        /^MemAvailable:/ { a = $2; has_a = 1 }
        /^MemFree:/      { f = $2 }
        /^Buffers:/      { b = $2 }
        /^Cached:/       { c = $2 }
        /^SwapTotal:/    { st = $2 }
        /^SwapFree:/     { sf = $2 }
        END {
            if (t <= 0) exit 1
            if (!has_a) a = f + b + c
            if (a > t) a = t
            su = st - sf; if (su < 0) su = 0
            printf "%d %d %d %d\n", t, t - a, st, su
        }' "$PROC_ROOT/meminfo"
}

# percent_of used total -> "12.3"
percent_of() {
    awk -v u="$1" -v t="$2" 'BEGIN { if (t <= 0) { printf "0.0"; exit } p = u * 100 / t; if (p > 100) p = 100; printf "%.1f", p }'
}

# Prints one line per filesystem: "<pct>\t<used_kb>\t<size_kb>\t<mount>".
read_disks() {
    local -a cmd=(df -Pk)
    local dedupe=1
    if (( ${#DISK_PATHS[@]} )); then
        cmd+=(-- "${DISK_PATHS[@]}")
        dedupe=0
    elif df -Pk -x tmpfs / >/dev/null 2>&1; then
        cmd+=(-x tmpfs -x devtmpfs -x squashfs -x efivarfs -x ramfs -x nsfs)
    fi
    "${cmd[@]}" 2>/dev/null | awk -v dedupe="$dedupe" '
        NR == 1 { next }
        {
            fs = $1; size = $2; used = $3; avail = $4; mnt = $6
            for (i = 7; i <= NF; i++) mnt = mnt " " $i
            if (size + 0 <= 0 || (used + avail) <= 0) next
            if (dedupe && seen[fs]++) next
            if (!dedupe && seen_m[mnt]++) next
            printf "%.1f\t%d\t%d\t%s\n", used * 100 / (used + avail), used, size, mnt
        }'
}

read_top_procs() {
    (( TOP_N > 0 )) || return 0
    command -v ps >/dev/null 2>&1 || return 0
    ps -eo pid=,pcpu=,pmem=,comm= --sort=-pcpu 2>/dev/null | head -n "$TOP_N"
    return 0
}

cpu_cores() {
    nproc 2>/dev/null && return
    local n; n=$(grep -c '^processor' "$PROC_ROOT/cpuinfo" 2>/dev/null)
    echo "${n:-1}"
}

format_duration() {   # seconds -> "3d 4h 12m" / "5m 3s"
    local s=${1%%.*}; is_uint "$s" || s=0
    local d=$(( s / 86400 )) h=$(( s % 86400 / 3600 )) m=$(( s % 3600 / 60 )) sec=$(( s % 60 ))
    if   (( d > 0 )); then printf '%dd %dh %dm' "$d" "$h" "$m"
    elif (( h > 0 )); then printf '%dh %dm' "$h" "$m"
    elif (( m > 0 )); then printf '%dm %ds' "$m" "$sec"
    else printf '%ds' "$sec"
    fi
}

human_kb() {   # 1536 -> 1.5M
    awk -v k="$1" 'BEGIN {
        split("K M G T P", u, " "); v = k + 0; i = 1
        while (v >= 1024 && i < 5) { v /= 1024; i++ }
        if (i == 1) printf "%dK", v; else printf "%.1f%s", v, u[i]
    }'
}

json_escape() {
    local s=$1
    s=${s//\\/\\\\}; s=${s//\"/\\\"}
    s=${s//$'\t'/\\t}; s=${s//$'\n'/\\n}; s=${s//$'\r'/\\r}
    printf '%s' "$s"
}

# Fills the global sample variables (CPU_PCT is set by the caller).
collect_sample() {
    local m
    m=$(read_meminfo) || die "cannot parse $PROC_ROOT/meminfo"
    read -r MEM_TOTAL MEM_USED SWAP_TOTAL SWAP_USED <<< "$m"
    MEM_PCT=$(percent_of "$MEM_USED" "$MEM_TOTAL")
    SWAP_PCT=$(percent_of "$SWAP_USED" "$SWAP_TOTAL")

    LOAD1="0.00"; LOAD5="0.00"; LOAD15="0.00"
    [[ -r $PROC_ROOT/loadavg ]] && read -r LOAD1 LOAD5 LOAD15 _ < "$PROC_ROOT/loadavg"
    UPTIME_S=0
    [[ -r $PROC_ROOT/uptime ]] && read -r UPTIME_S _ < "$PROC_ROOT/uptime"

    mapfile -t DISKS < <(read_disks)
    mapfile -t PROCS < <(read_top_procs)
}

# ----------------------------------------------------------------------------
# Thresholds & alerting
# ----------------------------------------------------------------------------
level_of() {   # pct limit -> ok | warn | crit
    awk -v p="$1" -v l="$2" 'BEGIN {
        if (l <= 0) { c = 90; w = 75 } else { c = l; w = l - 10; if (w < 0) w = 0 }
        if (p >= c) print "crit"; else if (p >= w) print "warn"; else print "ok"
    }'
}

is_over() { (( $2 > 0 )) && awk -v v="$1" -v l="$2" 'BEGIN { exit !(v >= l) }'; }

level_color() {
    case $1 in
        crit) printf '%s' "$C_RED" ;;
        warn) printf '%s' "$C_YELLOW" ;;
        *)    printf '%s' "$C_GREEN" ;;
    esac
}

run_hook() {   # event key label value limit message
    [[ -n $EXEC_CMD ]] || return 0
    local -a runner=(bash -c "$EXEC_CMD")
    command -v timeout >/dev/null 2>&1 && runner=(timeout 15 "${runner[@]}")
    if ! SYSMON_EVENT=$1 SYSMON_METRIC=$2 SYSMON_LABEL=$3 SYSMON_VALUE=$4 SYSMON_LIMIT=$5 \
         SYSMON_HOST=$HOST_NAME SYSMON_MESSAGE=$6 "${runner[@]}" </dev/null >/dev/null 2>&1; then
        add_recent "${C_YELLOW}${G_WARN} --exec command failed for ${3}${C_RESET}"
    fi
}

add_recent() {
    local ts; printf -v ts '%(%H:%M:%S)T' -1
    RECENT_EVENTS+=("${C_GREY}${ts}${C_RESET}  $1")
    (( ${#RECENT_EVENTS[@]} > 5 )) && RECENT_EVENTS=("${RECENT_EVENTS[@]: -5}")
    [[ $OUTPUT == quiet ]] && printf '%s  %s\n' "${C_GREY}${ts}${C_RESET}" "$1"
    return 0
}

emit_event() {   # kind key label value limit [still]
    local kind=$1 key=$2 label=$3 value=$4 limit=$5 still=${6-}
    local plain body tag line iso
    printf -v iso '%(%Y-%m-%dT%H:%M:%S%z)T' -1
    if [[ $kind == alert ]]; then
        ALERT_TOTAL+=1
        tag="ALERT"
        body="${label} at ${value}% (limit ${limit}%)${still:+, still high} on ${HOST_NAME}"
        line="${C_RED}${C_BOLD}${G_UP} ${label}${C_RESET}${C_RED} ${value}% ${G_GE} ${limit}%${still:+ (still high)}${C_RESET}"
    else
        tag="RECOVERED"
        body="${label} back to ${value}% (limit ${limit}%) on ${HOST_NAME}"
        line="${C_GREEN}${G_DOWN} ${label} recovered: ${value}% < ${limit}%${C_RESET}"
    fi
    plain="${tag} ${body}"
    add_recent "$line"

    if [[ -n $LOG_FILE ]]; then
        printf '%s [%s] %s\n' "$iso" "$tag" "$body" >> "$LOG_FILE" 2>/dev/null \
            || add_recent "${C_YELLOW}${G_WARN} could not write to ${LOG_FILE}${C_RESET}"
    fi
    if [[ $kind == alert ]]; then
        (( BELL )) && [[ -t 1 ]] && printf '\a'
        (( NOTIFY )) && notify-send -u critical "sysmon: ${label} ${value}%" "$plain" >/dev/null 2>&1
    fi
    run_hook "$kind" "$key" "$label" "$value" "$limit" "$plain"
}

check_threshold() {   # key label value limit
    local key=$1 label=$2 value=$3 limit=$4
    A_OVER[$key]=0
    (( limit > 0 )) || return 0
    local now streak last
    now=$(now_epoch)
    if is_over "$value" "$limit"; then
        A_OVER[$key]=1
        streak=$(( ${A_STREAK[$key]:-0} + 1 ))
        A_STREAK[$key]=$streak
        (( streak >= SUSTAIN )) || return 0
        if [[ ${A_ACTIVE[$key]:-0} == 1 ]]; then
            last=${A_LAST[$key]:-0}
            (( now - last >= COOLDOWN )) || return 0
            emit_event alert "$key" "$label" "$value" "$limit" still
        else
            emit_event alert "$key" "$label" "$value" "$limit"
        fi
        A_ACTIVE[$key]=1
        A_LAST[$key]=$now
    else
        A_STREAK[$key]=0
        if [[ ${A_ACTIVE[$key]:-0} == 1 ]]; then
            A_ACTIVE[$key]=0
            emit_event recover "$key" "$label" "$value" "$limit"
        fi
    fi
}

check_all() {
    check_threshold cpu  "CPU"    "$CPU_PCT"  "$CPU_LIMIT"
    check_threshold mem  "Memory" "$MEM_PCT"  "$MEM_LIMIT"
    (( SWAP_TOTAL > 0 )) && check_threshold swap "Swap" "$SWAP_PCT" "$SWAP_LIMIT"
    local d pct used size mnt
    for d in "${DISKS[@]}"; do
        IFS=$'\t' read -r pct used size mnt <<< "$d"
        check_threshold "disk:$mnt" "Disk $mnt" "$pct" "$DISK_LIMIT"
    done
}

# ----------------------------------------------------------------------------
# Rendering
# ----------------------------------------------------------------------------
render_bar() {   # pct width color
    local filled empty fb eb
    filled=$(awk -v p="$1" -v w="$2" 'BEGIN { f = int(p * w / 100 + 0.5); if (f > w) f = w; if (f < 0) f = 0; print f }')
    empty=$(( $2 - filled ))
    printf -v fb '%*s' "$filled" ''; fb=${fb// /$G_FULL}
    printf -v eb '%*s' "$empty" '';  eb=${eb// /$G_EMPTY}
    printf '%s%s%s%s%s' "$3" "$fb" "$C_GREY" "$eb" "$C_RESET"
}

short_mount() {
    local m=$1
    (( ${#m} > 14 )) && m="...${m: -11}"
    printf '%s' "$m"
}

metric_row() {   # label pct limit detail
    local lvl color limit_txt
    lvl=$(level_of "$2" "$3")
    color=$(level_color "$lvl")
    if (( $3 > 0 )); then limit_txt="${G_FLAG} $(printf '%3d' "$3")%"; else limit_txt="${G_FLAG}  off"; fi
    printf '  %s%-14s%s %s %s%s%6s%%%s  %s%s%s  %s\n' \
        "$C_BOLD" "$1" "$C_RESET" "$(render_bar "$2" 24 "$color")" \
        "$color" "$([[ $lvl == crit ]] && printf '%s' "$C_BOLD")" "$2" "$C_RESET" \
        "$C_GREY" "$limit_txt" "$C_RESET" "$4"
}

rule() {
    local r; printf -v r '%*s' "${1:-72}" ''
    printf '%s%s%s\n' "$C_GREY" "${r// /$G_RULE}" "$C_RESET"
}

section() { printf '\n %s%s%s\n' "$C_BOLD$C_BLUE" "$1" "$C_RESET"; }

render_dashboard() {
    local clock; printf -v clock '%(%H:%M:%S)T' -1
    local cores; cores=$(cpu_cores)

    printf ' %s%s SYSMON%s  %s%s%s %s %s %s up %s\n' \
        "$C_BOLD$C_CYAN" "$G_BOLT" "$C_RESET" "$C_BOLD" "$HOST_NAME" "$C_RESET" \
        "$G_DOT" "$KERNEL" "$G_DOT" "$(format_duration "$UPTIME_S")"
    printf ' %ssample %d %s every %ss %s %s%s\n' "$C_GREY" "$SAMPLE" "$G_DOT" "$INTERVAL" "$G_DOT" "$clock" "$C_RESET"
    rule 78

    metric_row "CPU" "$CPU_PCT" "$CPU_LIMIT" "${cores} cores ${G_DOT} load ${LOAD1} ${LOAD5} ${LOAD15}"
    metric_row "Memory" "$MEM_PCT" "$MEM_LIMIT" "$(human_kb "$MEM_USED") / $(human_kb "$MEM_TOTAL")"
    if (( SWAP_TOTAL > 0 )); then
        metric_row "Swap" "$SWAP_PCT" "$SWAP_LIMIT" "$(human_kb "$SWAP_USED") / $(human_kb "$SWAP_TOTAL")"
    else
        printf '  %s%-14s%s %sno swap configured%s\n' "$C_BOLD" "Swap" "$C_RESET" "$C_GREY" "$C_RESET"
    fi

    section "DISKS"
    if (( ${#DISKS[@]} == 0 )); then
        printf '  %sno filesystems reported by df%s\n' "$C_GREY" "$C_RESET"
    else
        local d pct used size mnt
        for d in "${DISKS[@]}"; do
            IFS=$'\t' read -r pct used size mnt <<< "$d"
            metric_row "$(short_mount "$mnt")" "$pct" "$DISK_LIMIT" "$(human_kb "$used") / $(human_kb "$size")"
        done
    fi

    if (( TOP_N > 0 && ${#PROCS[@]} > 0 )); then
        section "TOP PROCESSES"
        printf '  %s%7s  %6s  %6s  %s%s\n' "$C_GREY" "PID" "CPU%" "MEM%" "COMMAND" "$C_RESET"
        local p pid pcpu pmem comm
        for p in "${PROCS[@]}"; do
            read -r pid pcpu pmem comm <<< "$p"
            printf '  %7s  %s%6s%s  %6s  %s\n' "$pid" "$C_MAGENTA" "$pcpu" "$C_RESET" "$pmem" "${comm:0:40}"
        done
    fi

    section "ALERTS"
    if (( ${#RECENT_EVENTS[@]} == 0 )); then
        printf '  %sAll clear %s no thresholds crossed%s\n' "$C_GREEN" "$G_DOT" "$C_RESET"
    else
        local e
        for e in "${RECENT_EVENTS[@]}"; do printf '  %s\n' "$e"; done
    fi
    (( ALERT_TOTAL > 0 )) && printf '  %s%d alert(s) fired this session%s\n' "$C_GREY" "$ALERT_TOTAL" "$C_RESET"

    if (( LIVE )); then
        printf '\n %sCtrl+C to quit%s\n' "$C_GREY" "$C_RESET"
    fi
}

render_json() {
    local cores; cores=$(cpu_cores)
    local iso; printf -v iso '%(%Y-%m-%dT%H:%M:%S%z)T' -1
    local disks="" d pct used size mnt sep=""
    for d in "${DISKS[@]}"; do
        IFS=$'\t' read -r pct used size mnt <<< "$d"
        disks+="${sep}{\"mount\":\"$(json_escape "$mnt")\",\"percent\":${pct},\"used_kb\":${used},\"size_kb\":${size},\"limit\":${DISK_LIMIT},\"over_limit\":$( [[ ${A_OVER[disk:$mnt]:-0} == 1 ]] && echo true || echo false )}"
        sep=","
    done
    local b_cpu b_mem b_swap
    b_cpu=$( [[ ${A_OVER[cpu]:-0} == 1 ]] && echo true || echo false )
    b_mem=$( [[ ${A_OVER[mem]:-0} == 1 ]] && echo true || echo false )
    b_swap=$( [[ ${A_OVER[swap]:-0} == 1 ]] && echo true || echo false )
    printf '{"timestamp":"%s","host":"%s","kernel":"%s","uptime_seconds":%d,' \
        "$iso" "$(json_escape "$HOST_NAME")" "$(json_escape "$KERNEL")" "${UPTIME_S%%.*}"
    printf '"cpu":{"percent":%s,"limit":%d,"cores":%d,"load":[%s,%s,%s],"over_limit":%s},' \
        "$CPU_PCT" "$CPU_LIMIT" "$cores" "$LOAD1" "$LOAD5" "$LOAD15" "$b_cpu"
    printf '"memory":{"percent":%s,"used_kb":%d,"total_kb":%d,"limit":%d,"over_limit":%s},' \
        "$MEM_PCT" "$MEM_USED" "$MEM_TOTAL" "$MEM_LIMIT" "$b_mem"
    printf '"swap":{"percent":%s,"used_kb":%d,"total_kb":%d,"limit":%d,"over_limit":%s},' \
        "$SWAP_PCT" "$SWAP_USED" "$SWAP_TOTAL" "$SWAP_LIMIT" "$b_swap"
    printf '"disks":[%s],"alerts_fired":%d}\n' "$disks" "$ALERT_TOTAL"
}

render_summary() {
    [[ $OUTPUT == json ]] && return 0
    local elapsed=$(( $(now_epoch) - START_TS ))
    printf '\n %sSession summary%s\n' "$C_BOLD" "$C_RESET"
    printf '  Duration  %-10s  Samples  %d\n' "$(format_duration "$elapsed")" "$SAMPLE"
    printf '  Peak CPU  %-10s  Peak memory  %s\n' "${PEAK_CPU}%" "${PEAK_MEM}%"
    if (( ALERT_TOTAL > 0 )); then
        printf '  Alerts    %s%d fired%s%s\n' "$C_RED" "$ALERT_TOTAL" "$C_RESET" "${LOG_FILE:+  (logged to $LOG_FILE)}"
    else
        printf '  Alerts    %snone%s\n' "$C_GREEN" "$C_RESET"
    fi
}

# ----------------------------------------------------------------------------
# Main loop
# ----------------------------------------------------------------------------
finish() {
    if (( LIVE )); then printf '\033[?25h\n'; fi
    if (( SAMPLE > 0 )) && { (( LIVE )) || [[ $OUTPUT == quiet ]]; }; then
        render_summary
    fi
    (( ALERT_TOTAL > 0 )) && exit 2
    exit 0
}

on_interrupt() {
    trap - INT TERM
    printf '\n'
    finish
}

update_peaks() {
    PEAK_CPU=$(awk -v a="$PEAK_CPU" -v b="$CPU_PCT" 'BEGIN { print (b > a) ? b : a }')
    PEAK_MEM=$(awk -v a="$PEAK_MEM" -v b="$MEM_PCT" 'BEGIN { print (b > a) ? b : a }')
}

main() {
    parse_args "$@"
    setup_colors
    setup_glyphs
    check_platform

    local prev cur pt pi ct ci frame
    prev=$(read_cpu_ticks) || die "cannot parse $PROC_ROOT/stat"
    sleep "$PRIME_DELAY" 2>/dev/null

    [[ $OUTPUT == dashboard && $COUNT -ne 1 && -t 1 ]] && LIVE=1
    START_TS=$(now_epoch)
    trap on_interrupt INT TERM

    if (( LIVE )); then
        printf '\033[?25l\033[2J'
    elif [[ $OUTPUT == quiet ]]; then
        printf '%ssysmon %s watching %s (cpu %s%%, mem %s%%, disk %s%%, every %ss) %s Ctrl+C to stop%s\n' \
            "$C_GREY" "$G_DOT" "$HOST_NAME" "$CPU_LIMIT" "$MEM_LIMIT" "$DISK_LIMIT" "$INTERVAL" "$G_DOT" "$C_RESET"
    fi

    while :; do
        cur=$(read_cpu_ticks) || die "cannot parse $PROC_ROOT/stat"
        read -r pt pi <<< "$prev"
        read -r ct ci <<< "$cur"
        CPU_PCT=$(cpu_percent "$pt" "$pi" "$ct" "$ci")
        prev=$cur

        collect_sample
        SAMPLE+=1
        update_peaks
        check_all

        case $OUTPUT in
            json) render_json ;;
            dashboard)
                frame=$(render_dashboard)
                if (( LIVE )); then
                    printf '\033[H%s\033[J' "${frame//$'\n'/$'\033[K\n'}"
                else
                    (( SAMPLE > 1 )) && printf '\n'
                    printf '%s\n' "$frame"
                fi
                ;;
        esac

        (( COUNT > 0 && SAMPLE >= COUNT )) && break
        # Sleep in the background so Ctrl+C / SIGTERM interrupt the wait at once.
        sleep "$INTERVAL" &
        wait $! 2>/dev/null
    done
    finish
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
    main "$@"
fi
