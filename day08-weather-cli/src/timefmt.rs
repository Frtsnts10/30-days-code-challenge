//! Tiny date/time helpers (no chrono dependency). All functions work on
//! Unix timestamps shifted by the location's UTC offset.

const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// Days since 1970-01-01 -> (year, month, day). Howard Hinnant's algorithm.
pub fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

/// Local day number (days since epoch) for a timestamp and UTC offset in seconds.
pub fn local_day(ts: i64, tz_offset: i64) -> i64 {
    (ts + tz_offset).div_euclid(86_400)
}

pub fn weekday_name(day: i64) -> &'static str {
    // 1970-01-01 was a Thursday (index 4).
    WEEKDAYS[(day + 4).rem_euclid(7) as usize]
}

/// `YYYY-MM-DD` for a local day number.
pub fn iso_date(day: i64) -> String {
    let (y, m, d) = civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

/// `Fri 05 Dec` for a local day number.
pub fn short_date(day: i64) -> String {
    let (_, m, d) = civil_from_days(day);
    format!("{} {:02} {}", weekday_name(day), d, MONTHS[(m - 1) as usize])
}

/// `HH:MM` local time.
pub fn clock(ts: i64, tz_offset: i64) -> String {
    let secs = (ts + tz_offset).rem_euclid(86_400);
    format!("{:02}:{:02}", secs / 3600, (secs % 3600) / 60)
}

/// `Fri 05 Dec 2025, 14:00`.
pub fn full_datetime(ts: i64, tz_offset: i64) -> String {
    let day = local_day(ts, tz_offset);
    let (y, m, d) = civil_from_days(day);
    format!(
        "{} {:02} {} {}, {}",
        weekday_name(day),
        d,
        MONTHS[(m - 1) as usize],
        y,
        clock(ts, tz_offset)
    )
}

/// `UTC+05:30`, `UTC-08:00`, `UTC+00:00`.
pub fn utc_label(tz_offset: i64) -> String {
    let sign = if tz_offset < 0 { '-' } else { '+' };
    let a = tz_offset.abs();
    format!("UTC{}{:02}:{:02}", sign, a / 3600, (a % 3600) / 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_is_thursday() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(weekday_name(0), "Thu");
    }

    #[test]
    fn known_timestamp() {
        // 2025-12-05 14:00:00 UTC was a Friday
        assert_eq!(full_datetime(1_764_943_200, 0), "Fri 05 Dec 2025, 14:00");
        assert_eq!(full_datetime(1_764_943_200, 7 * 3600), "Fri 05 Dec 2025, 21:00");
    }

    #[test]
    fn crosses_midnight_with_offset() {
        // 22:00 UTC + 3h = next day 01:00
        let ts = 1_764_972_000; // 2025-12-05 22:00 UTC
        assert_eq!(full_datetime(ts, 3 * 3600), "Sat 06 Dec 2025, 01:00");
        assert_eq!(full_datetime(ts, -23 * 3600), "Thu 04 Dec 2025, 23:00");
    }

    #[test]
    fn leap_day() {
        // 2024-02-29 00:00 UTC
        assert_eq!(civil_from_days(1_709_164_800 / 86_400), (2024, 2, 29));
    }

    #[test]
    fn labels() {
        assert_eq!(utc_label(19_800), "UTC+05:30");
        assert_eq!(utc_label(-28_800), "UTC-08:00");
        assert_eq!(utc_label(0), "UTC+00:00");
        assert_eq!(iso_date(20_427), "2025-12-05");
        assert_eq!(short_date(20_427), "Fri 05 Dec");
    }
}
