//! Weekend backfill: how well did the tokenized weekend price anticipate Monday?
//!
//! For every weekend inside the hourly price history it takes three tokenized prices of an asset
//! (CoinGecko `/rwas/{id}/market_chart?days=90&interval=hourly`, series `tokenized_prices`), each at an exact
//! hourly point, no interpolation and no other source:
//!
//! * **Friday close**: 16:00 ET on the last trading day before the weekend (proxy for the last close),
//! * **Sunday implied**: 23:00 ET on the Sunday,
//! * **Monday proxy**: 10:00 ET on the first trading day after the weekend (proxy for the open).
//!
//! The instants come from `session::weekend_points` (NYSE calendar and daylight saving time).
//! Weekends where any of the three points is missing are listed as skipped, with the reason.
//!
//! Errors are percentages of the Monday proxy: `100 × (sunday − monday) / monday` for the weekend-implied
//! price and `100 × (friday − monday) / monday` for the "no move" baseline (Friday's price carried over).
//! Direction hit: the weekend move and the actual move have the same sign (`null` if either is exactly 0).
use std::collections::HashMap;

use serde_json::{json, Value};

use crate::{
    session::{et_parts, weekends_between, WeekendPoints},
    snapshots::iso,
};

pub const SCHEMA_VERSION: u32 = 1;

pub struct Series {
    pub id: String,
    pub ticker: String,
    pub name: Option<String>,
    /// `(epoch ms, tokenized price)`, any order.
    pub points: Vec<(i64, f64)>,
    /// Set when the history could not be fetched; the asset is listed with this reason and no results.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Outcome {
    pub friday: f64,
    pub sunday: f64,
    pub monday: f64,
}

impl Outcome {
    pub fn implied_move_pct(&self) -> f64 {
        100.0 * (self.sunday - self.friday) / self.friday
    }
    pub fn actual_move_pct(&self) -> f64 {
        100.0 * (self.monday - self.friday) / self.friday
    }
    /// Same definition as the desk's `mondayCheck`.
    pub fn monday_check_pct(&self) -> f64 {
        100.0 * (self.monday - self.sunday) / self.sunday
    }
    pub fn implied_error_pct(&self) -> f64 {
        100.0 * (self.sunday - self.monday) / self.monday
    }
    pub fn baseline_error_pct(&self) -> f64 {
        100.0 * (self.friday - self.monday) / self.monday
    }
    pub fn direction_hit(&self) -> Option<bool> {
        let (i, a) = (self.implied_move_pct(), self.actual_move_pct());
        (i != 0.0 && a != 0.0).then(|| (i > 0.0) == (a > 0.0))
    }
    pub fn implied_beats_baseline(&self) -> bool {
        self.implied_error_pct().abs() < self.baseline_error_pct().abs()
    }
}

fn point_json(t: i64, price: f64) -> Value {
    json!({ "t": iso(jiff::Timestamp::from_millisecond(t).unwrap_or(jiff::Timestamp::UNIX_EPOCH)), "price": price })
}

fn mean(values: &[f64]) -> Option<f64> {
    (!values.is_empty()).then(|| values.iter().sum::<f64>() / values.len() as f64)
}

fn median(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = v.len() / 2;
    Some(if v.len() % 2 == 0 { (v[mid - 1] + v[mid]) / 2.0 } else { v[mid] })
}

/// Aggregates for a set of outcomes (one asset, or all of them pooled).
pub fn summarize(outcomes: &[Outcome]) -> Value {
    let implied: Vec<f64> = outcomes.iter().map(|o| o.implied_error_pct().abs()).collect();
    let baseline: Vec<f64> = outcomes.iter().map(|o| o.baseline_error_pct().abs()).collect();
    let hits: Vec<bool> = outcomes.iter().filter_map(Outcome::direction_hit).collect();
    let hit_count = hits.iter().filter(|h| **h).count();
    json!({
        "weekends": outcomes.len(),
        "meanAbsErrorImpliedPct": mean(&implied),
        "meanAbsErrorBaselinePct": mean(&baseline),
        "medianAbsErrorImpliedPct": median(&implied),
        "medianAbsErrorBaselinePct": median(&baseline),
        "impliedBeatsBaseline": outcomes.iter().filter(|o| o.implied_beats_baseline()).count(),
        "directionCounted": hits.len(),
        "directionHits": hit_count,
        "directionHitRate": (!hits.is_empty()).then(|| hit_count as f64 / hits.len() as f64),
    })
}

fn et_date(t: i64) -> String {
    let p = et_parts(t);
    format!("{:04}-{:02}-{:02}", p.year, p.month, p.day)
}

fn methodology() -> Value {
    json!({
        "series": "Tokenized prices (CoinGecko RWA tokenized_prices, hourly). No equity feed, no official open or close.",
        "fridayClose": "Tokenized price at 16:00 ET on the last trading day before the weekend. Proxy for the last close.",
        "sundayImplied": "Tokenized price at 23:00 ET on the Sunday: the price the weekend implies for Monday.",
        "mondayOpenProxy": "Tokenized price at 10:00 ET on the first trading day after the weekend (Monday, or Tuesday after a Monday holiday). Proxy for the open: the first hourly point after 09:30 ET.",
        "impliedError": "100 x (sundayImplied - mondayOpenProxy) / mondayOpenProxy",
        "baselineError": "100 x (fridayClose - mondayOpenProxy) / mondayOpenProxy: the 'no move' forecast.",
        "directionHit": "The weekend move (Friday close to Sunday) and the actual move (Friday close to Monday proxy) have the same sign; not counted when either is exactly 0.",
        "points": "Each price is the exact hourly point; a weekend with any missing point is skipped for that asset and the reason is listed.",
        "calendar": "NYSE holidays from api-rs/src/session.rs; early closes are not modelled, so 16:00 ET is used even on early-close days.",
        "caveat": "Small sample (see window and the number of weekends), thin tokenized markets, a Monday proxy that is not the official open. Descriptive, not a forecast guarantee."
    })
}

/// Builds the whole document. `now_ms` limits it to weekends whose Monday point has passed.
pub fn build(series: &[Series], now_ms: i64) -> Value {
    let maps: Vec<HashMap<i64, f64>> = series.iter().map(|s| s.points.iter().filter(|(_, p)| p.is_finite() && *p > 0.0).copied().collect()).collect();
    let first = maps.iter().flat_map(|m| m.keys().copied()).min();
    let last = maps.iter().flat_map(|m| m.keys().copied()).max();
    let weekends: Vec<WeekendPoints> = match first {
        Some(since) => weekends_between(since, now_ms).into_iter().filter(|w| w.close >= since).collect(),
        None => vec![],
    };

    let mut per_asset: Vec<Vec<Outcome>> = vec![vec![]; series.len()];
    let mut weekend_rows = Vec::new();
    for w in &weekends {
        let mut results = Vec::new();
        for (i, s) in series.iter().enumerate() {
            if let Some(error) = &s.error {
                results.push(json!({ "assetId": s.id, "status": "skipped", "reason": format!("no price history: {error}") }));
                continue;
            }
            let fri = maps[i].get(&w.close).copied();
            let sun = maps[i].get(&w.sunday).copied();
            let mon = maps[i].get(&w.monday).copied();
            let (Some(friday), Some(sunday), Some(monday)) = (fri, sun, mon) else {
                let missing: Vec<String> = [("fridayClose", fri, w.close), ("sundayImplied", sun, w.sunday), ("mondayOpenProxy", mon, w.monday)]
                    .iter()
                    .filter(|(_, v, _)| v.is_none())
                    .map(|(label, _, t)| format!("{label} {}", iso(jiff::Timestamp::from_millisecond(*t).unwrap_or(jiff::Timestamp::UNIX_EPOCH))))
                    .collect();
                results.push(json!({ "assetId": s.id, "status": "skipped", "reason": format!("no price point at: {}", missing.join(", ")) }));
                continue;
            };
            let o = Outcome { friday, sunday, monday };
            per_asset[i].push(o);
            results.push(json!({
                "assetId": s.id,
                "status": "ok",
                "fridayClose": point_json(w.close, friday),
                "sundayImplied": point_json(w.sunday, sunday),
                "mondayOpenProxy": point_json(w.monday, monday),
                "impliedMovePct": o.implied_move_pct(),
                "actualMovePct": o.actual_move_pct(),
                "mondayCheckPct": o.monday_check_pct(),
                "impliedErrorPct": o.implied_error_pct(),
                "baselineErrorPct": o.baseline_error_pct(),
                "directionHit": o.direction_hit(),
                "impliedBeatsBaseline": o.implied_beats_baseline(),
            }));
        }
        let open_day = et_parts(w.open);
        weekend_rows.push(json!({
            "lastTradingDay": et_date(w.close),
            "firstTradingDay": et_date(w.open),
            "holidayShifted": open_day.weekday != jiff::civil::Weekday::Monday,
            "fridayClose": iso(jiff::Timestamp::from_millisecond(w.close).unwrap_or(jiff::Timestamp::UNIX_EPOCH)),
            "sundayImplied": iso(jiff::Timestamp::from_millisecond(w.sunday).unwrap_or(jiff::Timestamp::UNIX_EPOCH)),
            "mondayOpenProxy": iso(jiff::Timestamp::from_millisecond(w.monday).unwrap_or(jiff::Timestamp::UNIX_EPOCH)),
            "results": results,
        }));
    }

    let ts = |t: Option<i64>| t.map(|t| iso(jiff::Timestamp::from_millisecond(t).unwrap_or(jiff::Timestamp::UNIX_EPOCH)));
    let assets: Vec<Value> = series
        .iter()
        .zip(&maps)
        .zip(&per_asset)
        .map(|((s, m), outcomes)| {
            json!({
                "id": s.id,
                "ticker": s.ticker,
                "name": s.name,
                "points": m.len(),
                "firstPoint": ts(m.keys().copied().min()),
                "lastPoint": ts(m.keys().copied().max()),
                "error": s.error,
                "summary": summarize(outcomes),
            })
        })
        .collect();
    let pooled: Vec<Outcome> = per_asset.iter().flatten().copied().collect();
    json!({
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": iso(jiff::Timestamp::from_millisecond(now_ms).unwrap_or(jiff::Timestamp::UNIX_EPOCH)),
        "source": "CoinGecko /rwas/{id}/market_chart?days=90&interval=hourly (tokenized_prices)",
        "methodology": methodology(),
        "window": { "from": ts(first), "to": ts(last) },
        "assets": assets,
        "weekends": weekend_rows,
        "summary": summarize(&pooled),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::et_instant;

    const HOUR: i64 = 3_600_000;

    fn s(id: &str, points: Vec<(i64, f64)>) -> Series {
        Series { id: id.into(), ticker: id.to_uppercase(), name: None, points, error: None }
    }

    /// Friday 16:00 ET, Sunday 23:00 ET, 10:00 ET on the first trading day, as prices, plus decoys one hour
    /// before and after each target that must never be picked.
    fn weekend_points_of(w: &WeekendPoints, fri: f64, sun: f64, mon: f64) -> Vec<(i64, f64)> {
        let mut v = vec![(w.close, fri), (w.sunday, sun), (w.monday, mon)];
        for t in [w.close, w.sunday, w.monday] {
            v.push((t - HOUR, 7.0));
            v.push((t + HOUR, 9.0));
        }
        v
    }

    fn weekend_after(y: i32, m: u32, d: u32) -> WeekendPoints {
        crate::session::weekend_points(et_instant(y, m, d, 9, 30)).unwrap()
    }

    fn result<'a>(doc: &'a Value, weekend: usize, asset: &str) -> &'a Value {
        doc["weekends"][weekend]["results"].as_array().unwrap().iter().find(|r| r["assetId"] == asset).unwrap()
    }

    fn near(a: &Value, b: f64) {
        let a = a.as_f64().unwrap();
        assert!((a - b).abs() < 1e-9, "{a} vs {b}");
    }

    #[test]
    fn a_plain_weekend_is_computed_from_the_three_exact_points() {
        let w = weekend_after(2026, 12, 7);
        let doc = build(&[s("up", weekend_points_of(&w, 100.0, 102.0, 103.0))], et_instant(2026, 12, 7, 12, 0));
        assert_eq!(doc["weekends"].as_array().unwrap().len(), 1);
        let wk = &doc["weekends"][0];
        assert_eq!(wk["fridayClose"], "2026-12-04T21:00:00.000Z");
        assert_eq!(wk["sundayImplied"], "2026-12-07T04:00:00.000Z");
        assert_eq!(wk["mondayOpenProxy"], "2026-12-07T15:00:00.000Z");
        assert_eq!(wk["holidayShifted"], false);
        let r = result(&doc, 0, "up");
        assert_eq!(r["status"], "ok");
        near(&r["fridayClose"]["price"], 100.0);
        near(&r["sundayImplied"]["price"], 102.0);
        near(&r["mondayOpenProxy"]["price"], 103.0);
        near(&r["impliedMovePct"], 2.0);
        near(&r["actualMovePct"], 3.0);
        near(&r["mondayCheckPct"], 100.0 * 1.0 / 102.0);
        near(&r["impliedErrorPct"], 100.0 * -1.0 / 103.0);
        near(&r["baselineErrorPct"], 100.0 * -3.0 / 103.0);
        assert_eq!(r["directionHit"], true);
        assert_eq!(r["impliedBeatsBaseline"], true);
    }

    #[test]
    fn a_wrong_direction_and_a_baseline_win_are_reported() {
        let w = weekend_after(2026, 12, 7);
        let doc = build(&[s("down", weekend_points_of(&w, 100.0, 98.0, 101.0))], et_instant(2026, 12, 7, 12, 0));
        let r = result(&doc, 0, "down");
        near(&r["impliedErrorPct"], 100.0 * -3.0 / 101.0);
        near(&r["baselineErrorPct"], 100.0 * -1.0 / 101.0);
        assert_eq!(r["directionHit"], false);
        assert_eq!(r["impliedBeatsBaseline"], false);
    }

    #[test]
    fn a_flat_weekend_has_no_direction() {
        let w = weekend_after(2026, 12, 7);
        let doc = build(&[s("flat", weekend_points_of(&w, 100.0, 100.0, 105.0))], et_instant(2026, 12, 7, 12, 0));
        assert_eq!(result(&doc, 0, "flat")["directionHit"], Value::Null);
        assert_eq!(doc["summary"]["directionCounted"], 0);
        assert_eq!(doc["summary"]["directionHitRate"], Value::Null);
    }

    #[test]
    fn daylight_saving_time_moves_the_utc_hours_not_the_et_hours() {
        // Friday 2026-03-06 is EST, Sunday 23:00 and Monday 10:00 are EDT. A fixed UTC-5 offset would pick 04:00Z and 15:00Z.
        let w = weekend_after(2026, 3, 9);
        let doc = build(&[s("dst", weekend_points_of(&w, 50.0, 51.0, 52.0))], et_instant(2026, 3, 9, 12, 0));
        let wk = &doc["weekends"][0];
        assert_eq!(wk["fridayClose"], "2026-03-06T21:00:00.000Z");
        assert_eq!(wk["sundayImplied"], "2026-03-09T03:00:00.000Z");
        assert_eq!(wk["mondayOpenProxy"], "2026-03-09T14:00:00.000Z");
        near(&result(&doc, 0, "dst")["sundayImplied"]["price"], 51.0);
        near(&result(&doc, 0, "dst")["mondayOpenProxy"]["price"], 52.0);
    }

    #[test]
    fn a_monday_holiday_uses_tuesday_ten_am() {
        let w = weekend_after(2026, 9, 8); // Labor Day was Monday 2026-09-07
        let doc = build(&[s("lab", weekend_points_of(&w, 10.0, 11.0, 12.0))], et_instant(2026, 9, 8, 12, 0));
        let wk = &doc["weekends"][0];
        assert_eq!(wk["lastTradingDay"], "2026-09-04");
        assert_eq!(wk["firstTradingDay"], "2026-09-08");
        assert_eq!(wk["holidayShifted"], true);
        assert_eq!(wk["mondayOpenProxy"], "2026-09-08T14:00:00.000Z");
        near(&result(&doc, 0, "lab")["mondayOpenProxy"]["price"], 12.0);
    }

    #[test]
    fn a_missing_point_skips_that_asset_and_says_why() {
        let w = weekend_after(2026, 12, 7);
        let mut broken = weekend_points_of(&w, 100.0, 102.0, 103.0);
        broken.retain(|(t, _)| *t != w.sunday);
        let doc = build(&[s("ok", weekend_points_of(&w, 1.0, 2.0, 3.0)), s("gap", broken)], et_instant(2026, 12, 7, 12, 0));
        assert_eq!(result(&doc, 0, "ok")["status"], "ok");
        let r = result(&doc, 0, "gap");
        assert_eq!(r["status"], "skipped");
        let reason = r["reason"].as_str().unwrap();
        assert!(reason.contains("sundayImplied 2026-12-07T04:00:00.000Z"), "{reason}");
        assert!(!reason.contains("fridayClose") && !reason.contains("mondayOpenProxy"), "{reason}");
        assert_eq!(doc["summary"]["weekends"], 1);
        assert_eq!(doc["assets"][1]["summary"]["weekends"], 0);
    }

    #[test]
    fn weekends_before_an_assets_history_are_skipped_not_dropped() {
        let early = weekend_after(2026, 11, 30);
        let late = weekend_after(2026, 12, 7);
        let mut full = weekend_points_of(&early, 100.0, 101.0, 102.0);
        full.extend(weekend_points_of(&late, 100.0, 101.0, 102.0));
        let newer = weekend_points_of(&late, 5.0, 6.0, 7.0);
        let doc = build(&[s("full", full), s("newer", newer)], et_instant(2026, 12, 7, 12, 0));
        assert_eq!(doc["weekends"].as_array().unwrap().len(), 2);
        assert_eq!(result(&doc, 0, "newer")["status"], "skipped");
        assert_eq!(result(&doc, 1, "newer")["status"], "ok");
        assert_eq!(doc["assets"][0]["summary"]["weekends"], 2);
        assert_eq!(doc["assets"][1]["summary"]["weekends"], 1);
    }

    #[test]
    fn the_current_weekend_waits_for_its_monday_point() {
        let w = weekend_after(2026, 12, 7);
        let points = weekend_points_of(&w, 100.0, 102.0, 103.0);
        let before = build(&[s("a", points.clone())], et_instant(2026, 12, 7, 9, 59));
        assert!(before["weekends"].as_array().unwrap().is_empty());
        let after = build(&[s("a", points)], et_instant(2026, 12, 7, 10, 0));
        assert_eq!(after["weekends"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn summaries_are_means_medians_and_hit_rates_over_ok_results() {
        let a = Outcome { friday: 100.0, sunday: 102.0, monday: 103.0 }; // implied err -0.97087, baseline -2.91262, hit, beats
        let b = Outcome { friday: 100.0, sunday: 98.0, monday: 101.0 }; // implied err -2.97030, baseline -0.99010, miss, loses
        let c = Outcome { friday: 100.0, sunday: 100.0, monday: 110.0 }; // flat weekend, no direction
        let v = summarize(&[a, b, c]);
        let (ia, ib, ic) = (100.0 / 103.0, 300.0 / 101.0, 1000.0 / 110.0);
        near(&v["meanAbsErrorImpliedPct"], (ia + ib + ic) / 3.0);
        near(&v["medianAbsErrorImpliedPct"], ib);
        let (ba, bb, bc) = (300.0 / 103.0, 100.0 / 101.0, 1000.0 / 110.0);
        near(&v["meanAbsErrorBaselinePct"], (ba + bb + bc) / 3.0);
        assert_eq!(v["weekends"], 3);
        assert_eq!(v["impliedBeatsBaseline"], 1);
        assert_eq!(v["directionCounted"], 2);
        assert_eq!(v["directionHits"], 1);
        near(&v["directionHitRate"], 0.5);
        let empty = summarize(&[]);
        assert_eq!(empty["weekends"], 0);
        assert_eq!(empty["meanAbsErrorImpliedPct"], Value::Null);
    }

    #[test]
    fn an_asset_without_history_is_listed_with_its_error() {
        let w = weekend_after(2026, 12, 7);
        let broken = Series { id: "x".into(), ticker: "X".into(), name: None, points: vec![], error: Some("CoinGecko respondió 500".into()) };
        let doc = build(&[s("ok", weekend_points_of(&w, 1.0, 2.0, 3.0)), broken], et_instant(2026, 12, 7, 12, 0));
        assert_eq!(result(&doc, 0, "x")["status"], "skipped");
        assert_eq!(doc["assets"][1]["error"], "CoinGecko respondió 500");
        assert_eq!(doc["assets"][1]["points"], 0);
    }

    #[test]
    fn no_data_gives_an_empty_document() {
        let doc = build(&[], et_instant(2026, 12, 7, 12, 0));
        assert!(doc["weekends"].as_array().unwrap().is_empty());
        assert_eq!(doc["window"]["from"], Value::Null);
    }
}
