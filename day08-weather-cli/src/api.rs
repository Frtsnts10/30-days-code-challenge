//! Blocking OpenWeather client with timeouts, retries and friendly errors.

use crate::error::WeatherError;
use crate::models::{Current, Forecast};
use crate::units::Units;
use reqwest::blocking::Client;
use serde::de::DeserializeOwned;
use std::time::Duration;

pub const DEFAULT_BASE_URL: &str = "https://api.openweathermap.org/data/2.5";

/// What to look up.
#[derive(Debug, Clone, PartialEq)]
pub enum Location {
    City(String),
    Coords { lat: f64, lon: f64 },
}

impl Location {
    pub fn describe(&self) -> String {
        match self {
            Location::City(c) => c.clone(),
            Location::Coords { lat, lon } => format!("{lat},{lon}"),
        }
    }

    /// Parse `"LAT,LON"` and validate ranges.
    pub fn parse_coords(s: &str) -> Result<Location, WeatherError> {
        let bad = || WeatherError::InvalidInput(format!("Invalid coordinates \"{s}\". Use LAT,LON, e.g. 51.5,-0.12"));
        let (a, b) = s.split_once(',').ok_or_else(bad)?;
        let lat: f64 = a.trim().parse().map_err(|_| bad())?;
        let lon: f64 = b.trim().parse().map_err(|_| bad())?;
        if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
            return Err(WeatherError::InvalidInput(format!(
                "Coordinates out of range: latitude must be -90..90 and longitude -180..180 (got {s})"
            )));
        }
        Ok(Location::Coords { lat, lon })
    }

    pub fn city(name: &str) -> Result<Location, WeatherError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(WeatherError::InvalidInput("City name must not be empty".into()));
        }
        Ok(Location::City(name.to_string()))
    }
}

pub struct WeatherClient {
    http: Client,
    api_key: String,
    base_url: String,
    units: Units,
    lang: String,
    retries: u32,
    backoff_ms: u64,
}

impl WeatherClient {
    pub fn new(
        api_key: String,
        base_url: &str,
        units: Units,
        lang: &str,
        timeout_secs: u64,
        retries: u32,
    ) -> Result<Self, WeatherError> {
        let http = Client::builder()
            .timeout(Duration::from_secs(timeout_secs.max(1)))
            .user_agent(concat!("weather-cli/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| WeatherError::Network(e.without_url().to_string()))?;
        Ok(Self {
            http,
            api_key,
            base_url: base_url.trim_end_matches('/').to_string(),
            units,
            lang: lang.to_string(),
            retries,
            backoff_ms: 400,
        })
    }

    pub fn current(&self, loc: &Location) -> Result<Current, WeatherError> {
        self.get("weather", loc)
    }

    pub fn forecast(&self, loc: &Location) -> Result<Forecast, WeatherError> {
        self.get("forecast", loc)
    }

    fn get<T: DeserializeOwned>(&self, endpoint: &str, loc: &Location) -> Result<T, WeatherError> {
        let url = format!("{}/{}", self.base_url, endpoint);
        let mut attempt = 0;
        loop {
            let mut req = self.http.get(&url).query(&[
                ("appid", self.api_key.as_str()),
                ("units", self.units.api_param()),
                ("lang", self.lang.as_str()),
            ]);
            req = match loc {
                Location::City(c) => req.query(&[("q", c.as_str())]),
                Location::Coords { lat, lon } => req.query(&[("lat", lat.to_string()), ("lon", lon.to_string())]),
            };

            let outcome = match req.send() {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    match resp.text() {
                        Ok(body) => classify(status, &body, loc),
                        Err(e) => Err(map_transport(e)),
                    }
                }
                Err(e) => Err(map_transport(e)),
            };

            match outcome {
                Ok(body) => {
                    return serde_json::from_str::<T>(&body)
                        .map_err(|e| WeatherError::BadResponse(e.to_string()));
                }
                Err(err) if is_transient(&err) && attempt < self.retries => {
                    std::thread::sleep(Duration::from_millis(self.backoff_ms << attempt));
                    attempt += 1;
                }
                Err(err) => return Err(err),
            }
        }
    }
}

/// Network hiccups and 5xx responses are worth retrying; everything else is final.
fn is_transient(e: &WeatherError) -> bool {
    matches!(e, WeatherError::Timeout | WeatherError::Network(_) | WeatherError::Server(..))
}

/// `reqwest` errors embed the full URL (including the API key) - always strip it.
fn map_transport(e: reqwest::Error) -> WeatherError {
    let e = e.without_url();
    if e.is_timeout() {
        WeatherError::Timeout
    } else if e.is_connect() {
        WeatherError::Network("could not connect to the OpenWeather server".into())
    } else {
        WeatherError::Network(e.to_string())
    }
}

fn api_message(body: &str) -> String {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_string))
        .unwrap_or_else(|| body.chars().take(120).collect())
}

/// Turn an HTTP status + body into either the body (success) or a typed error.
pub fn classify(status: u16, body: &str, loc: &Location) -> Result<String, WeatherError> {
    match status {
        200..=299 => Ok(body.to_string()),
        401 => Err(WeatherError::InvalidApiKey),
        404 => Err(WeatherError::CityNotFound(loc.describe())),
        429 => Err(WeatherError::RateLimited),
        400 => Err(WeatherError::InvalidRequest(api_message(body))),
        500..=599 => Err(WeatherError::Server(status, api_message(body))),
        _ => Err(WeatherError::BadResponse(format!("HTTP {status}: {}", api_message(body)))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coords_parsing() {
        assert_eq!(
            Location::parse_coords("51.5, -0.12").unwrap(),
            Location::Coords { lat: 51.5, lon: -0.12 }
        );
        assert!(Location::parse_coords("51.5").is_err());
        assert!(Location::parse_coords("a,b").is_err());
        assert!(Location::parse_coords("91,0").is_err());
        assert!(Location::parse_coords("0,181").is_err());
    }

    #[test]
    fn city_validation() {
        assert!(Location::city("   ").is_err());
        assert_eq!(Location::city(" Paris ").unwrap(), Location::City("Paris".into()));
    }

    #[test]
    fn status_classification() {
        let loc = Location::City("Nowhere".into());
        assert!(classify(200, "{}", &loc).is_ok());
        assert!(matches!(classify(401, "", &loc), Err(WeatherError::InvalidApiKey)));
        assert!(matches!(classify(404, "", &loc), Err(WeatherError::CityNotFound(c)) if c == "Nowhere"));
        assert!(matches!(classify(429, "", &loc), Err(WeatherError::RateLimited)));
        assert!(matches!(
            classify(400, r#"{"cod":"400","message":"Nothing to geocode"}"#, &loc),
            Err(WeatherError::InvalidRequest(m)) if m == "Nothing to geocode"
        ));
        assert!(matches!(classify(503, "oops", &loc), Err(WeatherError::Server(503, m)) if m == "oops"));
        assert!(is_transient(&WeatherError::Timeout));
        assert!(!is_transient(&WeatherError::InvalidApiKey));
    }
}
