//! NYSE calendar in America/New_York. Mirrors the former `session.ts`.
//! Holidays are hardcoded for 2025-2026 and early closes are not modelled.
use std::sync::OnceLock;

use jiff::{civil::Weekday, tz::TimeZone, Timestamp};

const HOLIDAYS: &[&str] = &[
    "2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01",
    "2025-11-27", "2025-12-25", "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
    "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
];

const HOUR_MS: i64 = 3_600_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Parts {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub weekday: Weekday,
}

fn new_york() -> &'static TimeZone {
    static TZ: OnceLock<TimeZone> = OnceLock::new();
    TZ.get_or_init(|| TimeZone::get("America/New_York").expect("bundled tz database has America/New_York"))
}

/// Wall-clock parts in New York for a UTC instant in epoch milliseconds.
pub fn et_parts(time: i64) -> Parts {
    let ts = Timestamp::from_millisecond(time).unwrap_or(Timestamp::UNIX_EPOCH);
    let z = ts.to_zoned(new_york().clone());
    Parts {
        year: i32::from(z.year()),
        month: z.month() as u32,
        day: z.day() as u32,
        hour: z.hour() as u32,
        minute: z.minute() as u32,
        weekday: z.weekday(),
    }
}

fn key_of(p: &Parts) -> String {
    format!("{:04}-{:02}-{:02}", p.year, p.month, p.day)
}

/// Days since 1970-01-01 for a proleptic Gregorian date.
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let (y, m, d) = (i64::from(year) - i64::from(month <= 2), i64::from(month), i64::from(day));
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `Date.UTC(year, month - 1, day, hour, minute)`: hour may exceed 23.
fn utc_ms(year: i32, month: u32, day: u32, hour: i64, minute: i64) -> i64 {
    days_from_civil(year, month, day) * 86_400_000 + hour * HOUR_MS + minute * 60_000
}

/// The UTC instant at which New York shows the given wall-clock time.
pub fn et_instant(year: i32, month: u32, day: u32, hour: i64, minute: i64) -> i64 {
    let mut guess = utc_ms(year, month, day, hour + 5, minute);
    for _ in 0..4 {
        let p = et_parts(guess);
        let got = utc_ms(p.year, p.month, p.day, p.hour as i64, p.minute as i64);
        let want = utc_ms(year, month, day, hour, minute);
        guess += want - got;
    }
    guess
}

fn previous_day(year: i32, month: u32, day: u32) -> Parts {
    et_parts(et_instant(year, month, day, 12, 0) - 20 * HOUR_MS)
}

fn is_closed(p: &Parts) -> bool {
    p.weekday == Weekday::Saturday || p.weekday == Weekday::Sunday || HOLIDAYS.contains(&key_of(p).as_str())
}

pub fn last_session_close(now: i64) -> i64 {
    let mut p = et_parts(now);
    for _ in 0..12 {
        let close = et_instant(p.year, p.month, p.day, 16, 0);
        if !is_closed(&p) && close <= now {
            return close;
        }
        p = previous_day(p.year, p.month, p.day);
    }
    now
}

pub fn last_week_open(now: i64) -> Option<i64> {
    let mut p = et_parts(now);
    for _ in 0..14 {
        let open = et_instant(p.year, p.month, p.day, 9, 30);
        let prev = previous_day(p.year, p.month, p.day);
        if !is_closed(&p) && is_closed(&prev) && open <= now {
            return Some(open);
        }
        p = prev;
    }
    None
}

pub fn next_session_open(after: i64) -> i64 {
    let mut p = et_parts(after + HOUR_MS);
    for _ in 0..8 {
        let open = et_instant(p.year, p.month, p.day, 9, 30);
        if !is_closed(&p) && open > after {
            return open;
        }
        p = et_parts(et_instant(p.year, p.month, p.day, 12, 0) + 26 * HOUR_MS);
    }
    after
}

fn next_day(p: &Parts) -> Parts {
    et_parts(et_instant(p.year, p.month, p.day, 12, 0) + 26 * HOUR_MS)
}

/// True when the exchange is open on this New York calendar day (early closes are not modelled).
pub fn is_trading_day(p: &Parts) -> bool {
    !is_closed(p)
}

/// First trading day of the Monday-to-Friday week: Monday, or the first open day after a Monday holiday.
pub fn is_first_trading_day_of_week(p: &Parts) -> bool {
    if is_closed(p) {
        return false;
    }
    let mut q = previous_day(p.year, p.month, p.day);
    while q.weekday != Weekday::Sunday {
        if !is_closed(&q) {
            return false;
        }
        q = previous_day(q.year, q.month, q.day);
    }
    true
}

/// Last trading day of the week: Friday, or the last open day before a Friday holiday.
pub fn is_last_trading_day_of_week(p: &Parts) -> bool {
    if is_closed(p) {
        return false;
    }
    let mut q = next_day(p);
    while q.weekday != Weekday::Saturday {
        if !is_closed(&q) {
            return false;
        }
        q = next_day(&q);
    }
    true
}

/// The three instants of one weekend, all as epoch milliseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WeekendPoints {
    /// Last regular close before the weekend (16:00 ET).
    pub close: i64,
    /// Sunday 23:00 ET: the weekend-implied tokenized price.
    pub sunday: i64,
    /// 10:00 ET on the first trading day after the weekend: the tokenized "open" proxy.
    pub monday: i64,
    /// First regular open after the weekend (09:30 ET).
    pub open: i64,
}

/// Points of the weekend that ends at `open` (a 09:30 ET regular open). `None` when the closed
/// stretch before it is shorter than 48 hours, e.g. the Friday after Thanksgiving.
pub fn weekend_points(open: i64) -> Option<WeekendPoints> {
    let close = last_session_close(open - 1);
    if open - close < 48 * HOUR_MS {
        return None;
    }
    let mut p = et_parts(open);
    for _ in 0..8 {
        p = previous_day(p.year, p.month, p.day);
        if p.weekday == Weekday::Sunday {
            return Some(WeekendPoints { close, sunday: et_instant(p.year, p.month, p.day, 23, 0), monday: open + 30 * 60_000, open });
        }
    }
    None
}

/// The most recent regular open that follows a full weekend (see `weekend_points`), at or before `now`.
pub fn last_weekend_open(now: i64) -> Option<i64> {
    let mut at = now;
    for _ in 0..6 {
        let open = last_week_open(at)?;
        if weekend_points(open).is_some() {
            return Some(open);
        }
        at = open - 1;
    }
    None
}

/// Every weekend whose first-day 10:00 ET point lies at or before `until`, oldest first, starting no earlier than `since`.
pub fn weekends_between(since: i64, until: i64) -> Vec<WeekendPoints> {
    let mut out = Vec::new();
    let mut at = until;
    for _ in 0..200 {
        let Some(open) = last_weekend_open(at) else { break };
        if open < since {
            break;
        }
        if let Some(w) = weekend_points(open) {
            if w.monday <= until {
                out.push(w);
            }
        }
        at = open - 1;
    }
    out.reverse();
    out
}

pub fn in_regular_session(time: i64) -> bool {
    let p = et_parts(time);
    if is_closed(&p) {
        return false;
    }
    let minutes = p.hour * 60 + p.minute;
    (9 * 60 + 30..16 * 60).contains(&minutes)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Before,
    After,
}

/// Value of the point at or before (or at or after) `target`, nearest first.
pub fn nearest(points: &[(f64, f64)], target: f64, side: Side) -> Option<f64> {
    let mut best: Option<(f64, f64)> = None;
    for &(t, v) in points {
        if !t.is_finite() || !v.is_finite() {
            continue;
        }
        let better = match side {
            Side::Before => t <= target && best.is_none_or(|b| t > b.0),
            Side::After => t >= target && best.is_none_or(|b| t < b.0),
        };
        if better {
            best = Some((t, v));
        }
    }
    best.map(|b| b.1)
}

/// Like `nearest`, but only accepts a point within `max_ms` of the target on the requested side.
pub fn nearest_within(points: &[(f64, f64)], target: f64, side: Side, max_ms: f64) -> Option<f64> {
    let mut best: Option<(f64, f64)> = None;
    for &(t, v) in points {
        if !t.is_finite() || !v.is_finite() {
            continue;
        }
        let ok = match side {
            Side::Before => t <= target && target - t <= max_ms,
            Side::After => t >= target && t - target <= max_ms,
        };
        let better = ok
            && best.is_none_or(|b| match side {
                Side::Before => t > b.0,
                Side::After => t < b.0,
            });
        if better {
            best = Some((t, v));
        }
    }
    best.map(|b| b.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(y: i32, m: u32, d: u32, h: i64, min: i64) -> i64 {
        utc_ms(y, m, d, h, min)
    }

    // etInstant and DST
    #[test]
    fn maps_0930_et_to_1430_utc_during_est() {
        assert_eq!(et_instant(2026, 3, 7, 9, 30), utc(2026, 3, 7, 14, 30));
    }

    #[test]
    fn maps_0930_et_to_1330_utc_after_the_spring_forward() {
        assert_eq!(et_instant(2026, 3, 8, 9, 30), utc(2026, 3, 8, 13, 30));
    }

    #[test]
    fn maps_0930_et_to_1330_utc_the_saturday_before_the_fall_back() {
        assert_eq!(et_instant(2025, 11, 1, 9, 30), utc(2025, 11, 1, 13, 30));
    }

    #[test]
    fn maps_0930_et_to_1430_utc_after_the_fall_back() {
        assert_eq!(et_instant(2025, 11, 2, 9, 30), utc(2025, 11, 2, 14, 30));
    }

    #[test]
    fn round_trips_through_et_parts_on_both_sides_of_the_spring_forward() {
        assert_eq!(et_parts(et_instant(2026, 3, 7, 16, 0)).hour, 16);
        assert_eq!(et_parts(et_instant(2026, 3, 9, 9, 30)).hour, 9);
    }

    // lastSessionClose
    #[test]
    fn friday_close_at_the_close_itself() {
        let friday = et_instant(2026, 12, 4, 16, 0);
        assert_eq!(last_session_close(friday), friday);
    }

    #[test]
    fn friday_close_just_after_the_close() {
        let friday = et_instant(2026, 12, 4, 16, 0);
        assert_eq!(last_session_close(friday + 1000), friday);
    }

    #[test]
    fn thursday_close_just_before_friday_close() {
        let friday = et_instant(2026, 12, 4, 16, 0);
        assert_eq!(last_session_close(friday - 1000), et_instant(2026, 12, 3, 16, 0));
    }

    #[test]
    fn friday_close_through_the_weekend() {
        let friday = et_instant(2026, 12, 4, 16, 0);
        assert_eq!(last_session_close(et_instant(2026, 12, 5, 12, 0)), friday);
        assert_eq!(last_session_close(et_instant(2026, 12, 6, 20, 0)), friday);
    }

    #[test]
    fn friday_close_on_monday_before_that_session_closes() {
        let friday = et_instant(2026, 12, 4, 16, 0);
        assert_eq!(last_session_close(et_instant(2026, 12, 7, 9, 29)), friday);
        assert_eq!(last_session_close(et_instant(2026, 12, 7, 15, 59)), friday);
    }

    #[test]
    fn skips_thanksgiving_2025() {
        assert_eq!(last_session_close(et_instant(2025, 11, 27, 17, 0)), et_instant(2025, 11, 26, 16, 0));
    }

    #[test]
    fn skips_observed_independence_day_2026() {
        assert_eq!(last_session_close(et_instant(2026, 7, 3, 17, 0)), et_instant(2026, 7, 2, 16, 0));
    }

    #[test]
    fn skips_christmas_2025() {
        assert_eq!(last_session_close(et_instant(2025, 12, 25, 17, 0)), et_instant(2025, 12, 24, 16, 0));
    }

    // lastWeekOpen
    #[test]
    fn previous_monday_before_this_week_opens() {
        let monday_open = et_instant(2026, 12, 7, 9, 30);
        let prior = et_instant(2026, 11, 30, 9, 30);
        assert_eq!(last_week_open(monday_open - 1000), Some(prior));
        assert_eq!(last_week_open(et_instant(2026, 12, 6, 18, 0)), Some(prior));
    }

    #[test]
    fn this_monday_from_0930_et_onward() {
        let monday_open = et_instant(2026, 12, 7, 9, 30);
        assert_eq!(last_week_open(monday_open), Some(monday_open));
        assert_eq!(last_week_open(et_instant(2026, 12, 9, 12, 0)), Some(monday_open));
    }

    #[test]
    fn friday_after_thanksgiving_2026_is_a_week_open() {
        let friday_open = et_instant(2026, 11, 27, 9, 30);
        assert_eq!(last_week_open(friday_open), Some(friday_open));
        assert_eq!(last_week_open(et_instant(2026, 11, 29, 18, 0)), Some(friday_open));
    }

    // inRegularSession
    #[test]
    fn regular_session_is_0930_inclusive_to_1600_exclusive() {
        assert!(!in_regular_session(et_instant(2026, 12, 4, 9, 29)));
        assert!(in_regular_session(et_instant(2026, 12, 4, 9, 30)));
        assert!(in_regular_session(et_instant(2026, 12, 4, 15, 59)));
        assert!(!in_regular_session(et_instant(2026, 12, 4, 16, 0)));
    }

    #[test]
    fn regular_session_is_false_on_weekends_and_holidays() {
        assert!(!in_regular_session(et_instant(2026, 12, 5, 12, 0)));
        assert!(!in_regular_session(et_instant(2025, 11, 27, 12, 0)));
    }

    // nextSessionOpen
    #[test]
    fn next_open_jumps_from_friday_close_to_monday() {
        assert_eq!(next_session_open(et_instant(2026, 12, 4, 16, 0)), et_instant(2026, 12, 7, 9, 30));
    }

    #[test]
    fn next_open_skips_thanksgiving_2025() {
        assert_eq!(next_session_open(et_instant(2025, 11, 26, 16, 0)), et_instant(2025, 11, 28, 9, 30));
    }

    // nearest
    const POINTS: [(f64, f64); 3] = [(10.0, 1.0), (20.0, 2.0), (30.0, 3.0)];

    #[test]
    fn nearest_before_picks_the_last_point_at_or_before_the_target() {
        assert_eq!(nearest(&POINTS, 20.0, Side::Before), Some(2.0));
        assert_eq!(nearest(&POINTS, 25.0, Side::Before), Some(2.0));
        assert_eq!(nearest(&POINTS, 9.0, Side::Before), None);
    }

    #[test]
    fn nearest_after_picks_the_first_point_at_or_after_the_target() {
        assert_eq!(nearest(&POINTS, 20.0, Side::After), Some(2.0));
        assert_eq!(nearest(&POINTS, 21.0, Side::After), Some(3.0));
        assert_eq!(nearest(&POINTS, 31.0, Side::After), None);
    }

    // trading-week helpers and weekend points
    fn day(y: i32, m: u32, d: u32) -> Parts {
        et_parts(et_instant(y, m, d, 12, 0))
    }

    #[test]
    fn first_and_last_trading_day_of_a_normal_week() {
        assert!(is_first_trading_day_of_week(&day(2026, 12, 7)));
        assert!(!is_first_trading_day_of_week(&day(2026, 12, 8)));
        assert!(is_last_trading_day_of_week(&day(2026, 12, 4)));
        assert!(!is_last_trading_day_of_week(&day(2026, 12, 3)));
        assert!(!is_first_trading_day_of_week(&day(2026, 12, 5)) && !is_last_trading_day_of_week(&day(2026, 12, 6)));
    }

    #[test]
    fn a_friday_holiday_makes_thursday_the_last_trading_day() {
        // 2026-07-03 is the observed Independence Day.
        assert!(!is_last_trading_day_of_week(&day(2026, 7, 3)));
        assert!(is_last_trading_day_of_week(&day(2026, 7, 2)));
    }

    #[test]
    fn a_monday_holiday_makes_tuesday_the_first_trading_day() {
        // 2026-09-07 is Labor Day.
        assert!(!is_first_trading_day_of_week(&day(2026, 9, 7)));
        assert!(is_first_trading_day_of_week(&day(2026, 9, 8)));
        assert!(!is_first_trading_day_of_week(&day(2026, 9, 9)));
    }

    #[test]
    fn the_friday_after_thanksgiving_is_not_the_first_day_of_its_week() {
        assert!(!is_first_trading_day_of_week(&day(2026, 11, 27)));
    }

    #[test]
    fn weekend_points_of_a_plain_weekend() {
        let w = weekend_points(et_instant(2026, 12, 7, 9, 30)).unwrap();
        assert_eq!(w.close, utc(2026, 12, 4, 21, 0)); // Fri 16:00 EST
        assert_eq!(w.sunday, utc(2026, 12, 7, 4, 0)); // Sun 23:00 EST
        assert_eq!(w.monday, utc(2026, 12, 7, 15, 0)); // Mon 10:00 EST
        assert_eq!(w.open, utc(2026, 12, 7, 14, 30));
    }

    #[test]
    fn weekend_points_across_the_spring_forward() {
        // DST starts Sunday 2026-03-08 at 02:00. Friday is still EST, Sunday 23:00 and Monday are EDT.
        let w = weekend_points(et_instant(2026, 3, 9, 9, 30)).unwrap();
        assert_eq!(w.close, utc(2026, 3, 6, 21, 0));
        assert_eq!(w.sunday, utc(2026, 3, 9, 3, 0));
        assert_eq!(w.monday, utc(2026, 3, 9, 14, 0));
    }

    #[test]
    fn weekend_points_across_the_fall_back() {
        // DST ends Sunday 2026-11-01 at 02:00. Friday is EDT, Sunday 23:00 and Monday are EST.
        let w = weekend_points(et_instant(2026, 11, 2, 9, 30)).unwrap();
        assert_eq!(w.close, utc(2026, 10, 30, 20, 0));
        assert_eq!(w.sunday, utc(2026, 11, 2, 4, 0));
        assert_eq!(w.monday, utc(2026, 11, 2, 15, 0));
    }

    #[test]
    fn a_monday_holiday_moves_the_monday_point_to_tuesday() {
        let w = weekend_points(et_instant(2026, 9, 8, 9, 30)).unwrap();
        assert_eq!(w.close, utc(2026, 9, 4, 20, 0));
        assert_eq!(w.sunday, utc(2026, 9, 7, 3, 0)); // Sun 2026-09-06 23:00 EDT
        assert_eq!(w.monday, utc(2026, 9, 8, 14, 0));
    }

    #[test]
    fn a_closed_stretch_under_48_hours_is_not_a_weekend() {
        // Wednesday close to Friday open around Thanksgiving 2026.
        assert_eq!(weekend_points(et_instant(2026, 11, 27, 9, 30)), None);
    }

    #[test]
    fn last_weekend_open_skips_the_thanksgiving_friday() {
        // Friday 2026-11-27 midday: the last real weekend ended on Monday 2026-11-23.
        let got = last_weekend_open(et_instant(2026, 11, 27, 12, 0)).unwrap();
        assert_eq!(got, et_instant(2026, 11, 23, 9, 30));
    }

    #[test]
    fn weekends_between_lists_them_oldest_first_and_waits_for_the_monday_point() {
        let until = et_instant(2026, 12, 7, 9, 59); // before Monday 10:00 ET
        let list = weekends_between(et_instant(2026, 11, 1, 0, 0), until);
        let opens: Vec<i64> = list.iter().map(|w| w.open).collect();
        assert_eq!(opens, [et_instant(2026, 11, 2, 9, 30), et_instant(2026, 11, 9, 9, 30), et_instant(2026, 11, 16, 9, 30), et_instant(2026, 11, 23, 9, 30), et_instant(2026, 11, 30, 9, 30)]);
        let later = weekends_between(et_instant(2026, 11, 1, 0, 0), et_instant(2026, 12, 7, 10, 0));
        assert_eq!(later.last().unwrap().open, et_instant(2026, 12, 7, 9, 30));
    }

    #[test]
    fn nearest_within_rejects_points_that_are_too_far() {
        let pts = [(1000.0, 1.0), (5000.0, 2.0)];
        assert_eq!(nearest_within(&pts, 1500.0, Side::Before, 600.0), Some(1.0));
        assert_eq!(nearest_within(&pts, 4000.0, Side::Before, 600.0), None);
        assert_eq!(nearest_within(&pts, 4500.0, Side::After, 600.0), Some(2.0));
        assert_eq!(nearest_within(&pts, 1500.0, Side::After, 600.0), None);
    }
}
