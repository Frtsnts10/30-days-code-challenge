//! Data models for the OpenWeather `weather` and `forecast` endpoints,
//! plus daily aggregation of the 3-hourly forecast.

use crate::timefmt;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Condition {
    pub id: u32,
    pub main: String,
    pub description: String,
    pub icon: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct MainBlock {
    pub temp: f64,
    pub feels_like: f64,
    pub temp_min: f64,
    pub temp_max: f64,
    pub pressure: f64,
    pub humidity: f64,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Wind {
    pub speed: f64,
    pub deg: Option<f64>,
    pub gust: Option<f64>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Clouds {
    pub all: f64,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Precip {
    #[serde(rename = "1h")]
    pub h1: Option<f64>,
    #[serde(rename = "3h")]
    pub h3: Option<f64>,
}

impl Precip {
    /// Millimetres of precipitation in the reported window.
    pub fn amount(&self) -> f64 {
        self.h1.or(self.h3).unwrap_or(0.0)
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Sys {
    pub country: Option<String>,
    pub sunrise: Option<i64>,
    pub sunset: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Current {
    pub name: String,
    pub dt: i64,
    pub timezone: i64,
    pub weather: Vec<Condition>,
    pub main: MainBlock,
    pub wind: Wind,
    pub clouds: Clouds,
    pub visibility: Option<f64>,
    pub rain: Option<Precip>,
    pub snow: Option<Precip>,
    pub sys: Sys,
}

impl Current {
    pub fn condition(&self) -> Condition {
        self.weather.first().cloned().unwrap_or_default()
    }

    /// `London, GB` (or just the name when there is no country).
    pub fn place(&self) -> String {
        let name = if self.name.is_empty() { "Unknown location" } else { &self.name };
        match self.sys.country.as_deref() {
            Some(c) if !c.is_empty() => format!("{name}, {c}"),
            _ => name.to_string(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct ForecastEntry {
    pub dt: i64,
    pub main: MainBlock,
    pub weather: Vec<Condition>,
    pub wind: Wind,
    pub pop: f64,
    pub rain: Option<Precip>,
    pub snow: Option<Precip>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct City {
    pub name: String,
    pub country: String,
    pub timezone: i64,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Forecast {
    pub list: Vec<ForecastEntry>,
    pub city: City,
}

/// One calendar day (in the location's local time) condensed from 3-hourly entries.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DailySummary {
    pub date: String,
    pub weekday: String,
    pub label: String,
    pub condition: String,
    pub description: String,
    pub icon: String,
    pub temp_min: f64,
    pub temp_max: f64,
    /// Probability of precipitation, 0.0 - 1.0
    pub pop: f64,
    pub precipitation_mm: f64,
    pub humidity_avg: f64,
    pub wind_max: f64,
}

impl Forecast {
    /// Group the 3-hourly list by local calendar day and summarise at most `max_days` days.
    pub fn daily(&self, max_days: usize) -> Vec<DailySummary> {
        let tz = self.city.timezone;
        let mut groups: BTreeMap<i64, Vec<&ForecastEntry>> = BTreeMap::new();
        for e in &self.list {
            groups.entry(timefmt::local_day(e.dt, tz)).or_default().push(e);
        }

        groups
            .into_iter()
            .take(max_days)
            .map(|(day, entries)| summarise_day(day, &entries))
            .collect()
    }
}

fn summarise_day(day: i64, entries: &[&ForecastEntry]) -> DailySummary {
    let first_cond = |e: &ForecastEntry| e.weather.first().cloned().unwrap_or_default();

    // Prefer daytime slots to describe the day; fall back to all slots (e.g. last partial day).
    let daytime: Vec<&&ForecastEntry> =
        entries.iter().filter(|e| first_cond(e).icon.ends_with('d')).collect();
    let pool: Vec<&ForecastEntry> = if daytime.is_empty() {
        entries.to_vec()
    } else {
        daytime.into_iter().copied().collect()
    };

    // Most frequent condition group; ties go to the earliest one.
    let mut counts: Vec<(String, usize, Condition)> = Vec::new();
    for e in &pool {
        let c = first_cond(e);
        match counts.iter_mut().find(|(m, _, _)| *m == c.main) {
            Some(slot) => slot.1 += 1,
            None => counts.push((c.main.clone(), 1, c)),
        }
    }
    let mut best: Option<&(String, usize, Condition)> = None;
    for item in &counts {
        if best.is_none_or(|b| item.1 > b.1) {
            best = Some(item);
        }
    }
    let cond = best.map(|b| b.2.clone()).unwrap_or_default();

    let n = entries.len().max(1) as f64;
    DailySummary {
        date: timefmt::iso_date(day),
        weekday: timefmt::weekday_name(day).to_string(),
        label: timefmt::short_date(day),
        condition: cond.main,
        description: cond.description,
        icon: cond.icon,
        temp_min: entries.iter().map(|e| e.main.temp_min).fold(f64::INFINITY, f64::min),
        temp_max: entries.iter().map(|e| e.main.temp_max).fold(f64::NEG_INFINITY, f64::max),
        pop: entries.iter().map(|e| e.pop).fold(0.0, f64::max),
        precipitation_mm: entries
            .iter()
            .map(|e| {
                e.rain.as_ref().map_or(0.0, Precip::amount) + e.snow.as_ref().map_or(0.0, Precip::amount)
            })
            .sum(),
        humidity_avg: entries.iter().map(|e| e.main.humidity).sum::<f64>() / n,
        wind_max: entries.iter().map(|e| e.wind.speed).fold(0.0, f64::max),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CURRENT: &str = include_str!("../tests/fixtures/current.json");
    const FORECAST: &str = include_str!("../tests/fixtures/forecast.json");

    #[test]
    fn parses_current() {
        let c: Current = serde_json::from_str(CURRENT).unwrap();
        assert_eq!(c.place(), "London, GB");
        assert_eq!(c.condition().description, "broken clouds");
        assert_eq!(c.main.humidity, 76.0);
        assert_eq!(c.rain.as_ref().unwrap().amount(), 0.4);
        assert_eq!(c.wind.gust, Some(8.2));
    }

    #[test]
    fn tolerates_missing_fields() {
        let c: Current = serde_json::from_str(r#"{"name":"X","main":{"temp":1.5}}"#).unwrap();
        assert_eq!(c.place(), "X");
        assert_eq!(c.condition().main, "");
        assert!(c.visibility.is_none());
    }

    #[test]
    fn aggregates_daily() {
        let f: Forecast = serde_json::from_str(FORECAST).unwrap();
        assert_eq!(f.list.len(), 40);
        let days = f.daily(5);
        assert_eq!(days.len(), 5);
        assert_eq!(days[0].date, "2025-12-05");
        assert_eq!(days[0].weekday, "Fri");
        assert!(days.iter().all(|d| d.temp_min <= d.temp_max));
        assert!(days.iter().all(|d| (0.0..=1.0).contains(&d.pop)));
        assert_eq!(f.daily(2).len(), 2);
        assert_eq!(f.daily(0).len(), 0);
    }

    #[test]
    fn timezone_shifts_day_boundaries() {
        let mut f: Forecast = serde_json::from_str(FORECAST).unwrap();
        let utc_first = f.daily(10);
        f.city.timezone = 9 * 3600;
        let tokyo = f.daily(10);
        // The very first slot is 17:00 UTC -> 02:00 next day in UTC+9
        assert_eq!(utc_first[0].date, "2025-12-05");
        assert_eq!(tokyo[0].date, "2025-12-06");
    }

    #[test]
    fn empty_forecast_is_ok() {
        assert!(Forecast::default().daily(5).is_empty());
    }
}
