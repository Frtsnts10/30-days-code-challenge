//! API-key lookup: environment variable first, then a `.env` file in the current directory.

use crate::error::WeatherError;
use std::path::Path;

pub const KEY_VAR: &str = "OPENWEATHER_API_KEY";

/// Parse the content of a `.env` file into (key, value) pairs.
pub fn parse_env(content: &str) -> Vec<(String, String)> {
    content
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                return None;
            }
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (k, v) = line.split_once('=')?;
            let k = k.trim();
            if k.is_empty() {
                return None;
            }
            let mut v = v.trim();
            if v.len() >= 2
                && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\'')))
            {
                v = &v[1..v.len() - 1];
            }
            Some((k.to_string(), v.to_string()))
        })
        .collect()
}

/// Find the API key. `env_value` is the value of the process environment variable, if any.
pub fn resolve_key(env_value: Option<String>, env_file: &Path) -> Result<String, WeatherError> {
    let usable = |s: &str| !s.trim().is_empty() && s.trim() != "your_api_key_here";
    if let Some(v) = env_value {
        if usable(&v) {
            return Ok(v.trim().to_string());
        }
    }
    if let Ok(content) = std::fs::read_to_string(env_file) {
        for (k, v) in parse_env(&content) {
            if k == KEY_VAR && usable(&v) {
                return Ok(v.trim().to_string());
            }
        }
    }
    Err(WeatherError::MissingApiKey)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_env_file() {
        let c = "# comment\n\nexport A=1\nOPENWEATHER_API_KEY = \"abc123\"\nB='x y'\nbad line\n=novalue\n";
        let p = parse_env(c);
        assert!(p.contains(&("A".into(), "1".into())));
        assert!(p.contains(&("OPENWEATHER_API_KEY".into(), "abc123".into())));
        assert!(p.contains(&("B".into(), "x y".into())));
        assert_eq!(p.len(), 3);
    }

    #[test]
    fn env_var_wins_and_placeholder_is_rejected() {
        let missing = Path::new("/definitely/not/here/.env");
        assert_eq!(resolve_key(Some(" k1 ".into()), missing).unwrap(), "k1");
        assert!(resolve_key(Some("your_api_key_here".into()), missing).is_err());
        assert!(resolve_key(None, missing).is_err());
    }

    #[test]
    fn falls_back_to_file() {
        let dir = std::env::temp_dir().join(format!("weather-cli-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join(".env");
        std::fs::write(&f, "OPENWEATHER_API_KEY=filekey\n").unwrap();
        assert_eq!(resolve_key(None, &f).unwrap(), "filekey");
        assert_eq!(resolve_key(Some("".into()), &f).unwrap(), "filekey");
        std::fs::remove_dir_all(&dir).ok();
    }
}
