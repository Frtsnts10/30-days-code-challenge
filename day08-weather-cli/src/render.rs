//! Terminal rendering: pretty tables with optional colour.

use crate::models::{Current, DailySummary};
use crate::timefmt;
use crate::units::Units;
use comfy_table::modifiers::UTF8_ROUND_CORNERS;
use comfy_table::presets::UTF8_FULL;
use comfy_table::{Attribute, Cell, CellAlignment, Color, ContentArrangement, Table};

#[derive(Debug, Clone, Copy)]
pub struct Style {
    pub units: Units,
    pub color: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Tone {
    Cyan,
    Blue,
    Green,
    Yellow,
    Red,
    Dim,
}

impl Tone {
    fn ansi(self) -> &'static str {
        match self {
            Tone::Cyan => "36",
            Tone::Blue => "34",
            Tone::Green => "32",
            Tone::Yellow => "33",
            Tone::Red => "31",
            Tone::Dim => "2",
        }
    }

    fn table_color(self) -> Color {
        match self {
            Tone::Cyan => Color::Cyan,
            Tone::Blue => Color::Blue,
            Tone::Green => Color::Green,
            Tone::Yellow => Color::Yellow,
            Tone::Red => Color::Red,
            Tone::Dim => Color::DarkGrey,
        }
    }
}

impl Style {
    fn paint(&self, s: &str, tone: Tone) -> String {
        if self.color {
            format!("\x1b[{}m{}\x1b[0m", tone.ansi(), s)
        } else {
            s.to_string()
        }
    }

    fn bold(&self, s: &str) -> String {
        if self.color {
            format!("\x1b[1m{s}\x1b[0m")
        } else {
            s.to_string()
        }
    }

    fn cell(&self, text: impl ToString, tone: Option<Tone>) -> Cell {
        let c = Cell::new(text.to_string());
        match (self.color, tone) {
            (true, Some(t)) => c.fg(t.table_color()),
            _ => c,
        }
    }

    fn header(&self, text: &str) -> Cell {
        let c = Cell::new(text);
        if self.color {
            c.add_attribute(Attribute::Bold).fg(Color::Cyan)
        } else {
            c
        }
    }

    fn table(&self) -> Table {
        let mut t = Table::new();
        t.load_preset(UTF8_FULL)
            .apply_modifier(UTF8_ROUND_CORNERS)
            .set_content_arrangement(ContentArrangement::Dynamic);
        if self.color {
            t.enforce_styling();
        }
        t
    }

    fn temp_tone(&self, t: f64) -> Tone {
        let c = self.units.to_celsius(t);
        if c <= 0.0 {
            Tone::Cyan
        } else if c < 12.0 {
            Tone::Blue
        } else if c < 24.0 {
            Tone::Green
        } else if c < 32.0 {
            Tone::Yellow
        } else {
            Tone::Red
        }
    }
}

/// Emoji for an OpenWeather condition (id + icon code; the icon's last letter is `d`/`n`).
pub fn emoji(id: u32, icon: &str) -> &'static str {
    let night = icon.ends_with('n');
    match id {
        200..=232 => "⛈️",
        300..=321 => "🌦️",
        500..=504 => "🌧️",
        511 => "🌨️",
        520..=531 => "🌧️",
        600..=622 => "❄️",
        701 | 721 | 741 => "🌫️",
        711 | 731 | 751 | 761 | 762 => "🌫️",
        771 => "💨",
        781 => "🌪️",
        800 => if night { "🌙" } else { "☀️" },
        801 => if night { "☁️" } else { "🌤️" },
        802 => "⛅",
        803 | 804 => "☁️",
        _ => "🌡️",
    }
}

/// Compass point (16-wind rose) for a bearing in degrees.
pub fn compass(deg: f64) -> &'static str {
    const P: [&str; 16] = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    ];
    let idx = (((deg.rem_euclid(360.0)) / 22.5) + 0.5).floor() as usize % 16;
    P[idx]
}

/// Arrow showing where the wind is blowing *towards* (meteorological degrees say where it comes from).
pub fn wind_arrow(deg: f64) -> &'static str {
    const A: [&str; 8] = ["↓", "↙", "←", "↖", "↑", "↗", "→", "↘"];
    let idx = (((deg.rem_euclid(360.0)) / 45.0) + 0.5).floor() as usize % 8;
    A[idx]
}

/// A 10-segment bar for a percentage (clamped to 0..=100).
pub fn bar(percent: f64) -> String {
    let filled = ((percent.clamp(0.0, 100.0)) / 10.0).round() as usize;
    format!("{}{}", "█".repeat(filled), "░".repeat(10 - filled))
}

fn capitalise(s: &str) -> String {
    let mut ch = s.chars();
    match ch.next() {
        Some(f) => f.to_uppercase().collect::<String>() + ch.as_str(),
        None => String::new(),
    }
}

/// Full "current conditions" card.
pub fn render_current(c: &Current, st: &Style) -> String {
    let cond = c.condition();
    let tz = c.timezone;
    let u = st.units;
    let mut out = String::new();

    out.push_str(&format!("📍 {}\n", st.bold(&c.place())));
    out.push_str(&format!(
        "🕑 {} ({})\n\n",
        timefmt::full_datetime(c.dt, tz),
        timefmt::utc_label(tz)
    ));

    let desc = if cond.description.is_empty() { "No description".to_string() } else { capitalise(&cond.description) };
    out.push_str(&format!("{}  {}\n", emoji(cond.id, &cond.icon), st.bold(&desc)));
    let big = st.paint(&u.format_temp(c.main.temp), st.temp_tone(c.main.temp));
    out.push_str(&format!("    {}  (feels like {})\n\n", st.bold(&big), u.format_temp(c.main.feels_like)));

    let mut t = st.table();
    let mut row = |k: &str, v: String, tone: Option<Tone>| {
        t.add_row(vec![st.cell(k, Some(Tone::Dim)), st.cell(v, tone)]);
    };

    row("Temperature", u.format_temp(c.main.temp), Some(st.temp_tone(c.main.temp)));
    row("Feels like", u.format_temp(c.main.feels_like), Some(st.temp_tone(c.main.feels_like)));
    row(
        "Min / Max",
        format!("{} / {}", u.format_temp(c.main.temp_min), u.format_temp(c.main.temp_max)),
        None,
    );
    row("Humidity", format!("{:.0}%  {}", c.main.humidity, bar(c.main.humidity)), Some(Tone::Cyan));
    row("Pressure", format!("{:.0} hPa", c.main.pressure), None);

    let mut wind = u.format_speed(c.wind.speed);
    if let Some(d) = c.wind.deg {
        wind.push_str(&format!("  {} {} ({:.0}°)", wind_arrow(d), compass(d), d));
    }
    if let Some(g) = c.wind.gust {
        wind.push_str(&format!(", gusts {}", u.format_speed(g)));
    }
    row("Wind", wind, None);
    row("Cloud cover", format!("{:.0}%  {}", c.clouds.all, bar(c.clouds.all)), None);
    if let Some(v) = c.visibility {
        row("Visibility", u.format_visibility(v), None);
    }
    if let Some(r) = &c.rain {
        row("Rain", format!("{:.1} mm", r.amount()), Some(Tone::Blue));
    }
    if let Some(s) = &c.snow {
        row("Snow", format!("{:.1} mm", s.amount()), Some(Tone::Cyan));
    }
    if let (Some(rise), Some(set)) = (c.sys.sunrise, c.sys.sunset) {
        row(
            "Sun",
            format!("🌅 {}   🌇 {}", timefmt::clock(rise, tz), timefmt::clock(set, tz)),
            Some(Tone::Yellow),
        );
    }
    out.push_str(&t.to_string());
    out.push('\n');
    out
}

/// Multi-day forecast table.
pub fn render_forecast(place: &str, days: &[DailySummary], st: &Style) -> String {
    let u = st.units;
    let mut out = format!("📅 {}\n", st.bold(&format!("{}-day forecast for {}", days.len(), place)));

    if days.is_empty() {
        out.push_str("No forecast data available.\n");
        return out;
    }

    let mut t = st.table();
    t.set_header(vec![
        st.header("Day"),
        st.header("Conditions"),
        st.header("Min"),
        st.header("Max"),
        st.header("Rain %"),
        st.header("Precip"),
        st.header("Wind max"),
    ]);
    for d in days {
        let id = id_from_condition(&d.condition);
        let desc = if d.description.is_empty() { d.condition.clone() } else { capitalise(&d.description) };
        t.add_row(vec![
            st.cell(&d.label, None),
            st.cell(format!("{} {}", emoji(id, &d.icon), desc), None),
            st.cell(u.format_temp(d.temp_min), Some(st.temp_tone(d.temp_min))),
            st.cell(u.format_temp(d.temp_max), Some(st.temp_tone(d.temp_max))),
            st.cell(format!("{:.0}%", d.pop * 100.0), if d.pop >= 0.5 { Some(Tone::Blue) } else { Some(Tone::Dim) }),
            st.cell(format!("{:.1} mm", d.precipitation_mm), if d.precipitation_mm > 0.0 { Some(Tone::Blue) } else { Some(Tone::Dim) }),
            st.cell(u.format_speed(d.wind_max), None),
        ]);
    }
    for i in 2..7 {
        if let Some(col) = t.column_mut(i) {
            col.set_cell_alignment(CellAlignment::Right);
        }
    }
    out.push_str(&t.to_string());
    out.push('\n');
    out
}

/// The daily summary only keeps the condition group name; map it back to a representative id.
fn id_from_condition(main: &str) -> u32 {
    match main {
        "Thunderstorm" => 200,
        "Drizzle" => 300,
        "Rain" => 500,
        "Snow" => 600,
        "Mist" | "Smoke" | "Haze" | "Dust" | "Fog" | "Sand" | "Ash" => 701,
        "Squall" => 771,
        "Tornado" => 781,
        "Clear" => 800,
        "Clouds" => 803,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Forecast;

    const CURRENT: &str = include_str!("../tests/fixtures/current.json");
    const FORECAST: &str = include_str!("../tests/fixtures/forecast.json");

    fn plain() -> Style {
        Style { units: Units::Metric, color: false }
    }

    #[test]
    fn compass_points() {
        assert_eq!(compass(0.0), "N");
        assert_eq!(compass(359.0), "N");
        assert_eq!(compass(90.0), "E");
        assert_eq!(compass(250.0), "WSW");
        assert_eq!(compass(-90.0), "W");
        assert_eq!(wind_arrow(0.0), "↓");
        assert_eq!(wind_arrow(270.0), "→");
    }

    #[test]
    fn bars() {
        assert_eq!(bar(0.0), "░░░░░░░░░░");
        assert_eq!(bar(100.0), "██████████");
        assert_eq!(bar(76.0), "████████░░");
        assert_eq!(bar(250.0).chars().count(), 10);
        assert_eq!(bar(-5.0), "░░░░░░░░░░");
    }

    #[test]
    fn emoji_mapping() {
        assert_eq!(emoji(800, "01n"), "🌙");
        assert_eq!(emoji(800, "01d"), "☀️");
        assert_eq!(emoji(212, "11d"), "⛈️");
        assert_eq!(emoji(9999, ""), "🌡️");
    }

    #[test]
    fn current_card_contents() {
        let c: Current = serde_json::from_str(CURRENT).unwrap();
        let s = render_current(&c, &plain());
        for needle in [
            "London, GB",
            "Fri 05 Dec 2025, 14:00 (UTC+00:00)",
            "Broken clouds",
            "12.3°C",
            "feels like 11.2°C",
            "76%",
            "1012 hPa",
            "4.6 m/s",
            "WSW",
            "gusts 8.2 m/s",
            "10.0 km",
            "0.4 mm",
            "07:50",
            "15:50",
        ] {
            assert!(s.contains(needle), "missing {needle:?} in:\n{s}");
        }
        assert!(!s.contains('\x1b'), "plain mode must not emit ANSI codes");
    }

    #[test]
    fn imperial_units_render() {
        let c: Current = serde_json::from_str(CURRENT).unwrap();
        let s = render_current(&c, &Style { units: Units::Imperial, color: false });
        assert!(s.contains("°F") && s.contains("mph") && s.contains(" mi"));
    }

    #[test]
    fn colour_mode_emits_ansi() {
        let c: Current = serde_json::from_str(CURRENT).unwrap();
        let s = render_current(&c, &Style { units: Units::Metric, color: true });
        assert!(s.contains('\x1b'));
    }

    #[test]
    fn forecast_table() {
        let f: Forecast = serde_json::from_str(FORECAST).unwrap();
        let days = f.daily(3);
        let s = render_forecast("London, GB", &days, &plain());
        assert!(s.contains("3-day forecast for London, GB"));
        assert!(s.contains("Fri 05 Dec"));
        assert!(s.contains("Rain %"));
        assert_eq!(render_forecast("X", &[], &plain()).contains("No forecast data"), true);
    }

    #[test]
    fn handles_empty_current() {
        let s = render_current(&Current::default(), &plain());
        assert!(s.contains("Unknown location"));
    }
}
