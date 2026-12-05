use clap::{Parser, ValueEnum};
use std::io::IsTerminal;
use std::path::Path;
use std::process::ExitCode;
use weather_cli::api::{Location, WeatherClient, DEFAULT_BASE_URL};
use weather_cli::config;
use weather_cli::error::WeatherError;
use weather_cli::render::{render_current, render_forecast, Style};
use weather_cli::units::Units;

#[derive(Debug, Clone, Copy, ValueEnum)]
enum ColorMode {
    Auto,
    Always,
    Never,
}

/// Fast, colourful weather in your terminal (OpenWeather API).
#[derive(Parser, Debug)]
#[command(name = "weather", version, about, long_about = None, arg_required_else_help = true)]
struct Cli {
    /// City name(s), e.g. "London" or "Paris,FR". Quote names with spaces.
    #[arg(value_name = "CITY")]
    cities: Vec<String>,

    /// Look up by coordinates instead of a city name (LAT,LON)
    #[arg(long, value_name = "LAT,LON")]
    coords: Option<String>,

    /// Measurement units
    #[arg(short, long, value_enum, default_value_t = Units::Metric)]
    units: Units,

    /// Also show the multi-day forecast
    #[arg(short, long)]
    forecast: bool,

    /// Number of forecast days (1-5); implies --forecast
    #[arg(short, long, value_parser = clap::value_parser!(u8).range(1..=5))]
    days: Option<u8>,

    /// Language for descriptions (OpenWeather language code, e.g. en, id, de, fr)
    #[arg(short, long, default_value = "en")]
    lang: String,

    /// Print machine-readable JSON instead of tables
    #[arg(long)]
    json: bool,

    /// When to use colours
    #[arg(long, value_enum, default_value_t = ColorMode::Auto)]
    color: ColorMode,

    /// Request timeout in seconds
    #[arg(long, default_value_t = 10)]
    timeout: u64,

    /// Retries for network errors / 5xx responses
    #[arg(long, default_value_t = 2)]
    retries: u32,

    /// API base URL (for testing or proxies)
    #[arg(long, env = "OPENWEATHER_BASE_URL", default_value = DEFAULT_BASE_URL, hide = true)]
    base_url: String,
}

fn use_color(mode: ColorMode) -> bool {
    match mode {
        ColorMode::Always => true,
        ColorMode::Never => false,
        ColorMode::Auto => std::io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none(),
    }
}

fn print_error(err: &WeatherError, color: bool) {
    let (red, dim, reset) = if color { ("\x1b[1;31m", "\x1b[2m", "\x1b[0m") } else { ("", "", "") };
    eprintln!("{red}✖ {err}{reset}");
    if let Some(h) = err.hint() {
        for line in h.lines() {
            eprintln!("{dim}  {line}{reset}");
        }
    }
}

fn lookup(
    client: &WeatherClient,
    loc: &Location,
    cli: &Cli,
    style: &Style,
) -> Result<(String, serde_json::Value), WeatherError> {
    let want_forecast = cli.forecast || cli.days.is_some();
    let days = cli.days.unwrap_or(5) as usize;

    let current = client.current(loc)?;
    let mut text = render_current(&current, style);
    let mut json = serde_json::json!({ "location": current.place(), "units": cli.units.api_param(), "current": current });

    if want_forecast {
        let forecast = client.forecast(loc)?;
        let daily = forecast.daily(days);
        text.push('\n');
        text.push_str(&render_forecast(&current.place(), &daily, style));
        json["forecast"] = serde_json::to_value(&daily).unwrap_or_default();
    }
    Ok((text, json))
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let color = use_color(cli.color);
    let err_color = color || (std::io::stderr().is_terminal() && std::env::var_os("NO_COLOR").is_none() && matches!(cli.color, ColorMode::Auto));

    // Build the list of lookups.
    let mut targets: Vec<Result<Location, WeatherError>> = Vec::new();
    if let Some(c) = &cli.coords {
        targets.push(Location::parse_coords(c));
    }
    for c in &cli.cities {
        targets.push(Location::city(c));
    }
    if targets.is_empty() {
        eprintln!("Please give a city name or --coords LAT,LON. Try: weather --help");
        return ExitCode::from(2);
    }

    let key = match config::resolve_key(std::env::var(config::KEY_VAR).ok(), Path::new(".env")) {
        Ok(k) => k,
        Err(e) => {
            print_error(&e, err_color);
            return ExitCode::FAILURE;
        }
    };
    let client = match WeatherClient::new(key, &cli.base_url, cli.units, &cli.lang, cli.timeout, cli.retries) {
        Ok(c) => c,
        Err(e) => {
            print_error(&e, err_color);
            return ExitCode::FAILURE;
        }
    };

    let style = Style { units: cli.units, color };
    let mut failures = 0;
    let mut json_results = Vec::new();
    let total = targets.len();

    for (i, target) in targets.into_iter().enumerate() {
        let result = target.and_then(|loc| lookup(&client, &loc, &cli, &style));
        match result {
            Ok((text, json)) => {
                if cli.json {
                    json_results.push(json);
                } else {
                    if i > 0 {
                        println!();
                    }
                    print!("{text}");
                }
            }
            Err(e) => {
                failures += 1;
                print_error(&e, err_color);
            }
        }
    }

    if cli.json && !json_results.is_empty() {
        let value = if total == 1 { json_results.remove(0) } else { serde_json::Value::Array(json_results) };
        println!("{}", serde_json::to_string_pretty(&value).unwrap_or_default());
    }

    if failures > 0 { ExitCode::FAILURE } else { ExitCode::SUCCESS }
}
