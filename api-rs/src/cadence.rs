//! Recorder cadence. Two fast windows in New York time, a slow cadence otherwise:
//!
//! * `friday-close`: 15:45-16:15 ET on the last trading day of the week (Friday, or Thursday
//!   when Friday is a holiday), every `fast` interval (default 1 min).
//! * `monday-open`: 09:15-10:15 ET on the first trading day of the week (Monday, or Tuesday
//!   after a Monday holiday), every `fast` interval.
//! * everything else: every `slow` interval (default 15 min).
//!
//! Window bounds are minutes of the ET wall clock and both ends are inclusive (a capture at
//! 16:15:40 ET still counts as inside `15:45-16:15`). Everything goes through `session.rs`, so
//! the New York calendar and daylight saving time are handled in one place. Early closes are
//! not modelled (same as `session.rs`).
use std::time::Duration;

use serde_json::{json, Value};

use crate::{
    env,
    session::{et_parts, is_first_trading_day_of_week, is_last_trading_day_of_week},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub start: u32,
    pub end: u32,
}

impl Window {
    fn contains(&self, minute: u32) -> bool {
        (self.start..=self.end).contains(&minute)
    }

    /// `HH:MM-HH:MM` in ET, start not after end.
    pub fn parse(text: &str) -> Option<Window> {
        let (a, b) = text.trim().split_once('-')?;
        let minutes = |t: &str| -> Option<u32> {
            let (h, m) = t.trim().split_once(':')?;
            let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
            (h < 24 && m < 60).then_some(h * 60 + m)
        };
        let (start, end) = (minutes(a)?, minutes(b)?);
        (start <= end).then_some(Window { start, end })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CadenceConfig {
    pub slow: Duration,
    pub fast: Duration,
    pub friday: Window,
    pub monday: Window,
    pub windows_enabled: bool,
}

impl Default for CadenceConfig {
    fn default() -> Self {
        Self {
            slow: Duration::from_secs(15 * 60),
            fast: Duration::from_secs(60),
            friday: Window { start: 15 * 60 + 45, end: 16 * 60 + 15 },
            monday: Window { start: 9 * 60 + 15, end: 10 * 60 + 15 },
            windows_enabled: true,
        }
    }
}

impl CadenceConfig {
    /// `RECORD_INTERVAL_MS` (slow, as before), `RECORD_FAST_INTERVAL_MS`, `RECORD_FRIDAY_WINDOW`,
    /// `RECORD_MONDAY_WINDOW` (`HH:MM-HH:MM`, ET) and `RECORD_WINDOWS=off`. Bad values fall back to the defaults.
    pub fn from_env() -> Self {
        let mut c = Self::default();
        let ms = |key: &str| env::var(key).and_then(|v| v.parse::<u64>().ok()).filter(|v| *v >= 1000).map(Duration::from_millis);
        if let Some(d) = ms("RECORD_INTERVAL_MS") {
            c.slow = d;
        }
        if let Some(d) = ms("RECORD_FAST_INTERVAL_MS") {
            c.fast = d;
        }
        if let Some(w) = env::var("RECORD_FRIDAY_WINDOW").and_then(|v| Window::parse(&v)) {
            c.friday = w;
        }
        if let Some(w) = env::var("RECORD_MONDAY_WINDOW").and_then(|v| Window::parse(&v)) {
            c.monday = w;
        }
        c.windows_enabled = env::var("RECORD_WINDOWS").as_deref() != Some("off");
        c
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Fast(&'static str),
    Slow,
}

impl Mode {
    pub fn is_fast(&self) -> bool {
        matches!(self, Mode::Fast(_))
    }
}

/// Which cadence applies at this instant (epoch ms).
pub fn mode_at(time_ms: i64, cfg: &CadenceConfig) -> Mode {
    if !cfg.windows_enabled {
        return Mode::Slow;
    }
    let p = et_parts(time_ms);
    let minute = p.hour * 60 + p.minute;
    if cfg.friday.contains(minute) && is_last_trading_day_of_week(&p) {
        return Mode::Fast("friday-close");
    }
    if cfg.monday.contains(minute) && is_first_trading_day_of_week(&p) {
        return Mode::Fast("monday-open");
    }
    Mode::Slow
}

pub fn interval_for(mode: Mode, cfg: &CadenceConfig) -> Duration {
    if mode.is_fast() { cfg.fast } else { cfg.slow }
}

/// Time from `now_ms` to the next capture. Inside a window it is the fast interval; outside it is
/// the slow interval, shortened so the first capture of the next window lands on its first minute.
pub fn next_delay(now_ms: i64, cfg: &CadenceConfig) -> Duration {
    let mode = mode_at(now_ms, cfg);
    let base = interval_for(mode, cfg);
    if mode.is_fast() {
        return base;
    }
    let minute_start = now_ms - now_ms.rem_euclid(60_000);
    let steps = base.as_secs() / 60 + 1;
    for k in 1..=steps as i64 {
        let t = minute_start + k * 60_000;
        if mode_at(t, cfg).is_fast() {
            let delay = Duration::from_millis((t - now_ms) as u64);
            return delay.min(base);
        }
    }
    base
}

/// The `cadence` object of `status.json`.
pub fn describe(mode: Mode, cfg: &CadenceConfig) -> Value {
    match mode {
        Mode::Fast(window) => json!({ "mode": "fast", "window": window, "intervalSecs": cfg.fast.as_secs() }),
        Mode::Slow => json!({ "mode": "slow", "window": null, "intervalSecs": cfg.slow.as_secs() }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::et_instant;

    fn cfg() -> CadenceConfig {
        CadenceConfig::default()
    }

    fn at(y: i32, m: u32, d: u32, h: i64, min: i64) -> i64 {
        et_instant(y, m, d, h, min)
    }

    #[test]
    fn friday_window_edges_are_inclusive_of_the_whole_end_minute() {
        // Friday 2026-12-04.
        assert_eq!(mode_at(at(2026, 12, 4, 15, 44), &cfg()), Mode::Slow);
        assert_eq!(mode_at(at(2026, 12, 4, 15, 45), &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(at(2026, 12, 4, 16, 15), &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(at(2026, 12, 4, 16, 15) + 59_999, &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(at(2026, 12, 4, 16, 16), &cfg()), Mode::Slow);
    }

    #[test]
    fn monday_window_edges() {
        // Monday 2026-12-07.
        assert_eq!(mode_at(at(2026, 12, 7, 9, 14), &cfg()), Mode::Slow);
        assert_eq!(mode_at(at(2026, 12, 7, 9, 15), &cfg()), Mode::Fast("monday-open"));
        assert_eq!(mode_at(at(2026, 12, 7, 10, 15), &cfg()), Mode::Fast("monday-open"));
        assert_eq!(mode_at(at(2026, 12, 7, 10, 16), &cfg()), Mode::Slow);
    }

    #[test]
    fn the_windows_only_apply_on_their_own_day() {
        // Wednesday, Saturday and Sunday at 16:00 and 09:30 are slow; Friday morning is slow; Monday at 16:00 is slow.
        for (d, h, m) in [(2, 16, 0), (2, 9, 30), (5, 16, 0), (6, 9, 30), (4, 9, 30), (7, 16, 0)] {
            assert_eq!(mode_at(at(2026, 12, d, h, m), &cfg()), Mode::Slow, "dec {d} {h}:{m}");
        }
    }

    #[test]
    fn a_holiday_shifts_the_windows_to_the_neighbouring_trading_day() {
        // Fri 2026-07-03 is a holiday: Thursday 07-02 gets the close window, Friday gets nothing.
        assert_eq!(mode_at(at(2026, 7, 2, 16, 0), &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(at(2026, 7, 3, 16, 0), &cfg()), Mode::Slow);
        // Mon 2026-09-07 is a holiday: Tuesday 09-08 gets the open window, Monday nothing.
        assert_eq!(mode_at(at(2026, 9, 7, 9, 30), &cfg()), Mode::Slow);
        assert_eq!(mode_at(at(2026, 9, 8, 9, 30), &cfg()), Mode::Fast("monday-open"));
    }

    #[test]
    fn windows_follow_the_new_york_clock_across_daylight_saving_time() {
        // Fri 2026-03-06 (EST, 16:00 ET = 21:00 UTC) and Mon 2026-03-09 (EDT, 09:30 ET = 13:30 UTC).
        let fri_est = at(2026, 3, 6, 15, 45);
        assert_eq!(fri_est, 1_772_829_900_000); // 2026-03-06T20:45:00Z
        assert_eq!(mode_at(fri_est, &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(fri_est - 60_000, &cfg()), Mode::Slow);
        let mon_edt = at(2026, 3, 9, 9, 15);
        assert_eq!(mon_edt, 1_773_062_100_000); // 2026-03-09T13:15:00Z
        assert_eq!(mode_at(mon_edt, &cfg()), Mode::Fast("monday-open"));
        assert_eq!(mode_at(mon_edt - 60_000, &cfg()), Mode::Slow);
        // The same UTC wall time one hour off is outside the window on the other side of the change.
        assert_eq!(mode_at(at(2026, 3, 9, 9, 15) - 3_600_000, &cfg()), Mode::Slow);
        // Fall back: Fri 2026-10-30 is EDT (16:00 ET = 20:00 UTC), Mon 2026-11-02 is EST (09:15 ET = 14:15 UTC).
        assert_eq!(mode_at(at(2026, 10, 30, 16, 0), &cfg()), Mode::Fast("friday-close"));
        assert_eq!(mode_at(at(2026, 11, 2, 9, 15), &cfg()), Mode::Fast("monday-open"));
        assert_eq!(at(2026, 11, 2, 9, 15), 1_793_628_900_000); // 2026-11-02T14:15:00Z
    }

    #[test]
    fn delay_is_the_fast_interval_inside_a_window() {
        assert_eq!(next_delay(at(2026, 12, 4, 15, 50) + 12_000, &cfg()), Duration::from_secs(60));
        assert_eq!(next_delay(at(2026, 12, 7, 10, 15), &cfg()), Duration::from_secs(60));
    }

    #[test]
    fn delay_outside_a_window_lands_on_the_first_minute_of_the_next_one() {
        // Friday 15:40:30: window opens in 4.5 minutes, before the 15-minute slow interval ends.
        assert_eq!(next_delay(at(2026, 12, 4, 15, 40) + 30_000, &cfg()), Duration::from_millis(270_000));
        // Friday 15:20: the window is 25 minutes away, so a plain slow interval.
        assert_eq!(next_delay(at(2026, 12, 4, 15, 20), &cfg()), Duration::from_secs(900));
        // Monday 09:00:00 -> 09:15:00 is exactly one slow interval away.
        assert_eq!(next_delay(at(2026, 12, 7, 9, 0), &cfg()), Duration::from_secs(900));
        // Monday 09:14:59.5 -> half a second.
        assert_eq!(next_delay(at(2026, 12, 7, 9, 14) + 59_500, &cfg()), Duration::from_millis(500));
        // Plain weekday afternoon.
        assert_eq!(next_delay(at(2026, 12, 2, 12, 0), &cfg()), Duration::from_secs(900));
    }

    #[test]
    fn windows_can_be_switched_off() {
        let off = CadenceConfig { windows_enabled: false, ..cfg() };
        assert_eq!(mode_at(at(2026, 12, 4, 16, 0), &off), Mode::Slow);
        assert_eq!(next_delay(at(2026, 12, 4, 15, 44), &off), Duration::from_secs(900));
    }

    #[test]
    fn window_text_parses_and_rejects_nonsense() {
        assert_eq!(Window::parse("15:45-16:15"), Some(Window { start: 945, end: 975 }));
        assert_eq!(Window::parse(" 9:15 - 10:15 "), Some(Window { start: 555, end: 615 }));
        assert_eq!(Window::parse("16:15-15:45"), None);
        assert_eq!(Window::parse("25:00-26:00"), None);
        assert_eq!(Window::parse("nope"), None);
    }

    #[test]
    fn describe_has_mode_window_and_interval() {
        assert_eq!(describe(Mode::Fast("monday-open"), &cfg()), json!({"mode": "fast", "window": "monday-open", "intervalSecs": 60}));
        assert_eq!(describe(Mode::Slow, &cfg()), json!({"mode": "slow", "window": null, "intervalSecs": 900}));
    }
}
