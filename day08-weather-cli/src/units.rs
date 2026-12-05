//! Measurement systems supported by the OpenWeather API.

use clap::ValueEnum;

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum Units {
    /// Celsius, m/s
    Metric,
    /// Fahrenheit, mph
    Imperial,
    /// Kelvin, m/s
    Standard,
}

impl Units {
    /// Value for the `units` query parameter.
    pub fn api_param(self) -> &'static str {
        match self {
            Units::Metric => "metric",
            Units::Imperial => "imperial",
            Units::Standard => "standard",
        }
    }

    pub fn temp_symbol(self) -> &'static str {
        match self {
            Units::Metric => "°C",
            Units::Imperial => "°F",
            Units::Standard => " K",
        }
    }

    pub fn speed_unit(self) -> &'static str {
        match self {
            Units::Imperial => "mph",
            _ => "m/s",
        }
    }

    /// Convert a temperature in this unit system to Celsius (used for colouring).
    pub fn to_celsius(self, t: f64) -> f64 {
        match self {
            Units::Metric => t,
            Units::Imperial => (t - 32.0) * 5.0 / 9.0,
            Units::Standard => t - 273.15,
        }
    }

    pub fn format_temp(self, t: f64) -> String {
        format!("{:.1}{}", t, self.temp_symbol())
    }

    pub fn format_speed(self, s: f64) -> String {
        format!("{:.1} {}", s, self.speed_unit())
    }

    /// Visibility is always reported in metres by the API.
    pub fn format_visibility(self, metres: f64) -> String {
        match self {
            Units::Imperial => format!("{:.1} mi", metres / 1609.344),
            _ => format!("{:.1} km", metres / 1000.0),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn celsius_conversion() {
        assert!((Units::Imperial.to_celsius(212.0) - 100.0).abs() < 1e-9);
        assert!((Units::Standard.to_celsius(273.15)).abs() < 1e-9);
        assert_eq!(Units::Metric.to_celsius(5.0), 5.0);
    }

    #[test]
    fn formatting() {
        assert_eq!(Units::Metric.format_temp(12.34), "12.3°C");
        assert_eq!(Units::Imperial.format_speed(5.0), "5.0 mph");
        assert_eq!(Units::Metric.format_visibility(10000.0), "10.0 km");
        assert_eq!(Units::Imperial.format_visibility(1609.344), "1.0 mi");
    }
}
