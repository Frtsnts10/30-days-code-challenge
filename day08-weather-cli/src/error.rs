//! Friendly, user-facing error type.

use std::fmt;

#[derive(Debug)]
pub enum WeatherError {
    MissingApiKey,
    InvalidApiKey,
    CityNotFound(String),
    RateLimited,
    InvalidRequest(String),
    Timeout,
    Network(String),
    Server(u16, String),
    BadResponse(String),
    InvalidInput(String),
}

impl WeatherError {
    /// A short, actionable suggestion shown below the error message.
    pub fn hint(&self) -> Option<&'static str> {
        match self {
            WeatherError::MissingApiKey => Some(
                "Create a free key at https://home.openweathermap.org/api_keys, then run:\n  export OPENWEATHER_API_KEY=your_key\nor put OPENWEATHER_API_KEY=your_key in a .env file (see .env.example).",
            ),
            WeatherError::InvalidApiKey => Some(
                "Check OPENWEATHER_API_KEY. Brand-new keys can take up to ~2 hours to activate.",
            ),
            WeatherError::CityNotFound(_) => Some(
                "Check the spelling, or add a country code, e.g. \"Paris,FR\". You can also use --coords LAT,LON.",
            ),
            WeatherError::RateLimited => Some(
                "The free plan allows 60 calls/minute. Wait a moment and try again.",
            ),
            WeatherError::Timeout => Some("The server is slow. Try again, or raise --timeout."),
            WeatherError::Network(_) => Some("Check your internet connection or proxy settings."),
            WeatherError::Server(..) => Some("OpenWeather is having problems. Try again shortly."),
            _ => None,
        }
    }
}

impl fmt::Display for WeatherError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WeatherError::MissingApiKey => write!(f, "OPENWEATHER_API_KEY is not set"),
            WeatherError::InvalidApiKey => write!(f, "OpenWeather rejected the API key (HTTP 401)"),
            WeatherError::CityNotFound(c) => write!(f, "Location not found: {c}"),
            WeatherError::RateLimited => write!(f, "Too many requests (HTTP 429)"),
            WeatherError::InvalidRequest(m) => write!(f, "Invalid request: {m}"),
            WeatherError::Timeout => write!(f, "The request timed out"),
            WeatherError::Network(m) => write!(f, "Network error: {m}"),
            WeatherError::Server(code, m) => write!(f, "OpenWeather server error (HTTP {code}): {m}"),
            WeatherError::BadResponse(m) => write!(f, "Unexpected response from OpenWeather: {m}"),
            WeatherError::InvalidInput(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for WeatherError {}
