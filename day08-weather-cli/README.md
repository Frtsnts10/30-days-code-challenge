# 🌦️ Weather CLI

> **Day 8 / 30** — a fast, colourful weather command-line tool written in **Rust**, powered by the [OpenWeather](https://openweathermap.org/api) API.

Current conditions as a tidy terminal card, plus an optional multi-day forecast table. It supports several cities at once, three unit systems, 40+ languages, JSON output and solid network error handling (timeouts, retries with back-off, friendly messages, API key never printed).

## ✨ Features

- 🌡️ Current weather: temperature, feels-like, min/max, humidity & cloud bars, pressure, wind (speed, compass, gusts), visibility, rain/snow, sunrise/sunset in **local time**
- 📅 1–5 day forecast, condensed from the 3-hourly data (min/max, rain probability, precipitation, wind)
- 🏙️ Many cities in one call: `weather London Tokyo "New York"`
- 📍 Lookup by coordinates: `--coords 51.5,-0.12`
- 🎨 Temperature-aware colours, auto-disabled when piped or when `NO_COLOR` is set
- 🧾 `--json` for scripts
- 🔁 Automatic retries (network errors / 5xx) with exponential back-off, configurable timeout
- 🔒 API key via environment variable or `.env` (never hard-coded, never shown in errors)

## 📋 Prerequisites

- [Rust](https://rustup.rs) 1.75 or newer (`rustc --version`)
- A free OpenWeather API key: <https://home.openweathermap.org/api_keys> (new keys can take up to ~2 hours to activate)

## 🚀 Install

```bash
git clone https://github.com/Frtsnts10/30-days-code-challenge.git
cd 30-days-code-challenge/day08-weather-cli

cp .env.example .env          # then put your key in .env
# or: export OPENWEATHER_API_KEY=your_key

cargo build --release         # binary: target/release/weather
```

Optionally install it on your `PATH`: `cargo install --path .`

## ▶️ Usage

```text
weather [OPTIONS] [CITY]...

  -u, --units <UNITS>     metric (default) | imperial | standard
  -f, --forecast          also show the forecast (5 days)
  -d, --days <1-5>        number of forecast days (implies --forecast)
  -l, --lang <CODE>       description language: en, id, de, fr, ...
      --coords <LAT,LON>  look up by coordinates
      --json              machine-readable output
      --color <WHEN>      auto (default) | always | never
      --timeout <SECS>    request timeout (default 10)
      --retries <N>       retries for network errors / 5xx (default 2)
```

### Example

```console
$ weather London --days 4
📍 London, GB
🕑 Fri 05 Dec 2025, 14:00 (UTC+00:00)

☁️  Broken clouds
    12.3°C  (feels like 11.2°C)

╭─────────────┬──────────────────────────────────────╮
│ Temperature ┆ 12.3°C                               │
├╌╌╌╌╌╌╌╌╌╌╌╌╌┼╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┤
│ Feels like  ┆ 11.2°C                               │
│ Min / Max   ┆ 10.9°C / 13.5°C                      │
│ Humidity    ┆ 76%  ████████░░                      │
│ Pressure    ┆ 1012 hPa                             │
│ Wind        ┆ 4.6 m/s  → WSW (250°), gusts 8.2 m/s │
│ Cloud cover ┆ 75%  ████████░░                      │
│ Visibility  ┆ 10.0 km                              │
│ Rain        ┆ 0.4 mm                               │
│ Sun         ┆ 🌅 07:50   🌇 15:50                  │
╰─────────────┴──────────────────────────────────────╯

📅 4-day forecast for London, GB
╭────────────┬────────────────────┬───────┬────────┬────────┬────────┬──────────╮
│ Day        ┆ Conditions         ┆   Min ┆    Max ┆ Rain % ┆ Precip ┆ Wind max │
╞════════════╪════════════════════╪═══════╪════════╪════════╪════════╪══════════╡
│ Fri 05 Dec ┆ 🌧️ Light rain      ┆ 6.2°C ┆  7.8°C ┆    80% ┆ 3.6 mm ┆  6.8 m/s │
│ Sat 06 Dec ┆ ☀️ Clear sky       ┆ 6.0°C ┆ 11.7°C ┆    10% ┆ 0.0 mm ┆  6.6 m/s │
│ ...        ┆                    ┆       ┆        ┆        ┆        ┆          │
╰────────────┴────────────────────┴───────┴────────┴────────┴────────┴──────────╯
```

(The sample above was produced against a local mock server with fixture data; with a real key you get live data.)

More examples:

```bash
weather "New York" -u imperial -f        # Fahrenheit + forecast
weather Jakarta Bandung --lang id        # two cities, Indonesian descriptions
weather --coords -6.2,106.85 --json      # JSON for scripts
weather Paris,FR | less -R --color always
```

Errors are friendly and actionable, and the exit code is `1` if any lookup fails (`2` for bad usage):

```console
$ weather Atlantis
✖ Location not found: Atlantis
  Check the spelling, or add a country code, e.g. "Paris,FR". You can also use --coords LAT,LON.
```

## 🧪 Tests

```bash
cargo test
```

37 tests: unit tests (time maths, unit conversion, forecast aggregation, rendering, `.env` parsing, error classification) and end-to-end tests that run the real binary against a local mock OpenWeather server (success, 401, 404, 429, 503 + retry, garbage JSON, unreachable server, key-leak check, multi-city, JSON output, `.env` loading).

## 🗂️ Project structure

```
day08-weather-cli/
├── Cargo.toml
├── .env.example
├── .gitignore
├── README.md
├── src/
│   ├── main.rs      # CLI (clap), orchestration, exit codes
│   ├── lib.rs
│   ├── api.rs       # blocking client, retries, error classification
│   ├── config.rs    # API key lookup (env var, .env file)
│   ├── error.rs     # friendly error type with hints
│   ├── models.rs    # API models + daily forecast aggregation
│   ├── render.rs    # tables, colours, emoji, compass, bars
│   ├── timefmt.rs   # dependency-free local date/time formatting
│   └── units.rs     # metric / imperial / standard
└── tests/
    ├── cli.rs       # end-to-end tests with a mock server
    └── fixtures/    # sample API responses
```

## 📄 License

MIT — see [../LICENSE](../LICENSE).
