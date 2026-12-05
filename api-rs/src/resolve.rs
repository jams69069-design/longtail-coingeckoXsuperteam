//! Close a paper call when its hour is up.
//!
//! The price is a CoinGecko point nearest the expiry, within 30 minutes.
//! Crypto uses `/coins/{id}/market_chart` `prices`. An RWA uses
//! `/rwas/{id}/market_chart` `tokenized_prices`, the same series the sealed
//! price came from. Outside the regular NYSE session that print is a proxy,
//! not the official quote. A missing or non-positive point is left unresolved.
//! Nothing here invents a price.

use serde_json::Value;

use crate::session;

/// A CoinGecko print is usable when it lands within this of the expiry.
const NEAR_MS: i64 = 30 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Win,
    Loss,
    Flat,
}

impl Outcome {
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Win => "win",
            Outcome::Loss => "loss",
            Outcome::Flat => "flat",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Quote {
    pub price: f64,
    pub proxy: bool,
}

/// Long wins when the expiry price is above the sealed price, loses when it is
/// below, and is flat when the two are equal. Short is the mirror. Wait is flat.
pub fn judge(side: &str, sealed: f64, at_expiry: f64) -> Outcome {
    if side == "wait" || sealed == at_expiry {
        return Outcome::Flat;
    }
    let up = at_expiry > sealed;
    match (side, up) {
        ("long", true) | ("short", false) => Outcome::Win,
        ("long", false) | ("short", true) => Outcome::Loss,
        _ => Outcome::Flat,
    }
}

pub fn chart_path(asset: &str, kind: &str) -> Option<String> {
    if !safe_asset(asset) {
        return None;
    }
    Some(if kind == "rwa" {
        format!("/rwas/{asset}/market_chart?days=1&interval=hourly")
    } else {
        format!("/coins/{asset}/market_chart?vs_currency=usd&days=1")
    })
}

/// Read the CoinGecko series for this asset. Returns nothing when the series
/// has no positive price within [`NEAR_MS`] of the expiry.
pub fn quote_from_chart(kind: &str, body: &Value, at_ms: i64) -> Option<Quote> {
    let series = if kind == "rwa" {
        "tokenized_prices"
    } else {
        "prices"
    };
    let price = price_near(&points(body.get(series)), at_ms)?;
    let proxy = kind == "rwa" && !session::in_regular_session(at_ms);
    Some(Quote { price, proxy })
}

fn safe_asset(asset: &str) -> bool {
    (1..=80).contains(&asset.len())
        && asset
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn points(value: Option<&Value>) -> Vec<(i64, f64)> {
    let Some(rows) = value.and_then(Value::as_array) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|row| {
            let row = row.as_array()?;
            Some((stamp(row.first()?)?, row.get(1)?.as_f64()?))
        })
        .collect()
}

fn stamp(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| {
        value
            .as_u64()
            .and_then(|n| i64::try_from(n).ok())
            .or_else(|| value.as_f64().map(|n| n as i64))
    })
}

fn price_near(points: &[(i64, f64)], at_ms: i64) -> Option<f64> {
    let mut best: Option<(i64, f64)> = None;
    for (stamp, price) in points {
        if !price.is_finite() || *price <= 0.0 {
            continue;
        }
        let dist = (stamp - at_ms).abs();
        if best.is_none_or(|(so_far, _)| dist < so_far) {
            best = Some((dist, *price));
        }
    }
    best.filter(|(dist, _)| *dist <= NEAR_MS)
        .map(|(_, price)| price)
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::Timestamp;
    use serde_json::json;

    fn ms(iso: &str) -> i64 {
        iso.parse::<Timestamp>().unwrap().as_millisecond()
    }

    #[test]
    fn long_short_and_wait_from_fixture_prices() {
        assert_eq!(judge("long", 100.0, 110.0), Outcome::Win);
        assert_eq!(judge("long", 100.0, 90.0), Outcome::Loss);
        assert_eq!(judge("long", 100.0, 100.0), Outcome::Flat);
        assert_eq!(judge("short", 100.0, 90.0), Outcome::Win);
        assert_eq!(judge("short", 100.0, 110.0), Outcome::Loss);
        assert_eq!(judge("short", 100.0, 100.0), Outcome::Flat);
        assert_eq!(judge("wait", 50.0, 40.0), Outcome::Flat);
        assert_eq!(judge("wait", 50.0, 80.0), Outcome::Flat);
        assert_eq!(judge("wait", 50.0, 50.0), Outcome::Flat);
    }

    #[test]
    fn chart_uses_the_coingecko_point_at_expiry_and_skips_a_bad_one() {
        let at = ms("2026-12-05T19:00:00.000Z");
        let body = json!({
            "prices": [[at - 3_600_000, 90.0], [at, 110.0], [at + 31 * 60 * 1000, 999.0]],
        });
        let quote = quote_from_chart("crypto", &body, at).unwrap();
        assert_eq!(quote.price, 110.0);
        assert!(!quote.proxy);

        let far = json!({ "prices": [[at - 31 * 60 * 1000, 110.0]] });
        assert!(quote_from_chart("crypto", &far, at).is_none());
        let zero = json!({ "prices": [[at, 0.0]] });
        assert!(quote_from_chart("crypto", &zero, at).is_none());
        assert!(quote_from_chart("crypto", &json!({ "prices": [] }), at).is_none());
    }

    #[test]
    fn an_rwa_outside_the_nyse_session_is_the_tokenized_proxy() {
        // Saturday, and a Tuesday 10:00 ET (15:00 UTC) inside the regular session.
        let closed = ms("2026-12-05T19:00:00.000Z");
        let open = ms("2026-12-08T15:00:00.000Z");
        let off = json!({
            "prices": [[closed, 999.0]],
            "tokenized_prices": [[closed, 106.2]],
        });
        let quote = quote_from_chart("rwa", &off, closed).unwrap();
        assert_eq!(quote.price, 106.2);
        assert!(quote.proxy);

        let session = json!({
            "prices": [[open, 999.0]],
            "tokenized_prices": [[open, 106.2]],
        });
        let quote = quote_from_chart("rwa", &session, open).unwrap();
        assert_eq!(quote.price, 106.2);
        assert!(!quote.proxy);
        assert!(session::in_regular_session(open));
        assert!(!session::in_regular_session(closed));
    }

    #[test]
    fn the_chart_path_is_the_coingecko_series_for_that_kind() {
        assert_eq!(
            chart_path("bitcoin", "crypto").as_deref(),
            Some("/coins/bitcoin/market_chart?vs_currency=usd&days=1")
        );
        assert_eq!(
            chart_path("nvidia-2", "rwa").as_deref(),
            Some("/rwas/nvidia-2/market_chart?days=1&interval=hourly")
        );
        assert!(chart_path("nope/../x", "crypto").is_none());
    }
}
