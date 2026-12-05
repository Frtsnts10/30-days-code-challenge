//! End-to-end tests: run the real binary against a local mock OpenWeather server.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;

const CURRENT: &str = include_str!("fixtures/current.json");
const FORECAST: &str = include_str!("fixtures/forecast.json");

struct Mock {
    base: String,
    hits: Arc<AtomicUsize>,
}

/// Start a mock server. Behaviour depends on the request: `q=Nowhere` -> 404, `appid=bad` -> 401,
/// `q=Flaky` -> 503 on the first call then success, `q=Limited` -> 429, `q=Garbage` -> invalid JSON.
fn start_mock() -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let hits = Arc::new(AtomicUsize::new(0));
    let flaky_hits = Arc::new(AtomicUsize::new(0));
    let h = hits.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = req.lines().next().unwrap_or("").to_string();
            h.fetch_add(1, Ordering::SeqCst);

            let (status, body) = if line.contains("appid=bad") {
                (401, r#"{"cod":401,"message":"Invalid API key."}"#.to_string())
            } else if line.contains("q=Nowhere") {
                (404, r#"{"cod":"404","message":"city not found"}"#.to_string())
            } else if line.contains("q=Limited") {
                (429, r#"{"cod":429,"message":"rate limit"}"#.to_string())
            } else if line.contains("q=Garbage") {
                (200, "<html>not json</html>".to_string())
            } else if line.contains("q=Flaky") && flaky_hits.fetch_add(1, Ordering::SeqCst) == 0 {
                (503, r#"{"message":"temporarily unavailable"}"#.to_string())
            } else if line.contains("GET /weather") {
                (200, CURRENT.to_string())
            } else if line.contains("GET /forecast") {
                (200, FORECAST.to_string())
            } else {
                (404, "{}".to_string())
            };
            let resp = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = s.write_all(resp.as_bytes());
        }
    });
    Mock { base: format!("http://127.0.0.1:{port}"), hits }
}

fn run(mock: &Mock, key: Option<&str>, args: &[&str]) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_weather"));
    cmd.args(args)
        .env_remove("OPENWEATHER_API_KEY")
        .env("OPENWEATHER_BASE_URL", &mock.base)
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env("no_proxy", "127.0.0.1,localhost")
        .env_remove("HTTP_PROXY")
        .env_remove("http_proxy")
        .env_remove("ALL_PROXY")
        .env_remove("all_proxy")
        .current_dir(std::env::temp_dir()); // no stray .env file
    if let Some(k) = key {
        cmd.env("OPENWEATHER_API_KEY", k);
    }
    cmd.output().unwrap()
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).to_string()
}
fn err(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).to_string()
}

#[test]
fn shows_current_weather() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["London", "--color", "never"]);
    assert!(o.status.success(), "stderr: {}", err(&o));
    let s = out(&o);
    assert!(s.contains("London, GB") && s.contains("Broken clouds") && s.contains("12.3°C"), "{s}");
    assert!(!s.contains('\x1b'));
}

#[test]
fn shows_forecast_with_days() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["London", "--days", "3", "--color", "never", "-u", "imperial"]);
    assert!(o.status.success(), "stderr: {}", err(&o));
    let s = out(&o);
    assert!(s.contains("3-day forecast for London, GB"), "{s}");
    assert!(s.contains("Rain %"));
}

#[test]
fn json_output_is_valid() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["London", "--forecast", "--json"]);
    assert!(o.status.success());
    let v: serde_json::Value = serde_json::from_str(&out(&o)).expect("valid JSON");
    assert_eq!(v["location"], "London, GB");
    assert_eq!(v["forecast"].as_array().unwrap().len(), 5);
    assert_eq!(v["current"]["main"]["humidity"], 76.0);
}

#[test]
fn multiple_cities_json_is_array_and_partial_failure_exits_1() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["London", "Paris", "--json"]);
    let v: serde_json::Value = serde_json::from_str(&out(&o)).unwrap();
    assert_eq!(v.as_array().unwrap().len(), 2);

    let o = run(&m, Some("good"), &["London", "Nowhere", "--color", "never"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(out(&o).contains("London"), "successful city must still be printed");
    assert!(err(&o).contains("Location not found: Nowhere"));
}

#[test]
fn missing_key_gives_friendly_error() {
    let m = start_mock();
    let o = run(&m, None, &["London"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("OPENWEATHER_API_KEY is not set"));
    assert_eq!(m.hits.load(Ordering::SeqCst), 0, "must not call the API without a key");
}

#[test]
fn invalid_key_is_reported_and_not_leaked() {
    let m = start_mock();
    let o = run(&m, Some("bad"), &["London"]);
    assert_eq!(o.status.code(), Some(1));
    let e = err(&o);
    assert!(e.contains("rejected the API key"), "{e}");
    assert!(!e.contains("appid"));
}

#[test]
fn rate_limit_and_garbage_responses() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["Limited"]);
    assert!(err(&o).contains("Too many requests"));
    let o = run(&m, Some("good"), &["Garbage", "--retries", "0"]);
    assert!(err(&o).contains("Unexpected response"));
}

#[test]
fn retries_transient_server_errors() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["Flaky", "--color", "never"]);
    assert!(o.status.success(), "stderr: {}", err(&o));
    assert!(out(&o).contains("London"));

    let m = start_mock();
    let o = run(&m, Some("good"), &["Flaky", "--retries", "0"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("server error"));
}

#[test]
fn unreachable_server_reports_network_error_without_key() {
    let m = start_mock();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_weather"));
    let o = cmd
        .args(["London", "--retries", "0", "--timeout", "2"])
        .env("OPENWEATHER_API_KEY", "secretkey123")
        .env("OPENWEATHER_BASE_URL", "http://127.0.0.1:1")
        .env("NO_PROXY", "127.0.0.1")
        .env_remove("HTTP_PROXY")
        .env_remove("http_proxy")
        .env_remove("ALL_PROXY")
        .output()
        .unwrap();
    drop(m);
    assert_eq!(o.status.code(), Some(1));
    let e = err(&o);
    assert!(e.contains("Network error"), "{e}");
    assert!(!e.contains("secretkey123"), "API key leaked: {e}");
}

#[test]
fn coords_and_input_validation() {
    let m = start_mock();
    let o = run(&m, Some("good"), &["--coords", "51.5,-0.12", "--color", "never"]);
    assert!(o.status.success(), "stderr: {}", err(&o));
    let o = run(&m, Some("good"), &["--coords", "abc"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("Invalid coordinates"));
    let o = run(&m, Some("good"), &["  "]);
    assert!(err(&o).contains("must not be empty"));
    let o = run(&m, Some("good"), &["London", "--days", "9"]);
    assert_eq!(o.status.code(), Some(2));
}

#[test]
fn reads_key_from_dotenv_file() {
    let m = start_mock();
    let dir = std::env::temp_dir().join(format!("weather-e2e-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(".env"), "OPENWEATHER_API_KEY=fromfile\n").unwrap();
    let o = Command::new(env!("CARGO_BIN_EXE_weather"))
        .args(["London", "--color", "never"])
        .current_dir(&dir)
        .env_remove("OPENWEATHER_API_KEY")
        .env("OPENWEATHER_BASE_URL", &m.base)
        .env("NO_PROXY", "127.0.0.1")
        .env_remove("HTTP_PROXY")
        .env_remove("http_proxy")
        .env_remove("ALL_PROXY")
        .output()
        .unwrap();
    std::fs::remove_dir_all(&dir).ok();
    assert!(o.status.success(), "stderr: {}", err(&o));
}
