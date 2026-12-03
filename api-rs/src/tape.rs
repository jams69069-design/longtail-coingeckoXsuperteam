//! `GET /tape?tf=1d|1w|1M&pool=|coin=&label=`: closed daily candles of a Solana pool from CoinGecko
//! onchain OHLCV, rolled into weeks or months. Ported from the former Node API (`api/src/tape.ts`,
//! `crypto.ts`). The scoring overlay (`paintTape`, `reading.side/score`) lived in `api/src/rule.ts`,
//! which was never committed ("Local scoring. Never commit."), so the overlay is returned empty.
use std::{
    collections::BTreeMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use jiff::{Timestamp, civil::Date, tz::TimeZone};
use serde::Serialize;
use serde_json::Value;

use crate::{
    cg::Cg,
    sessiondesk::{ApiError, encode_uri_component},
};

const DAY: i64 = 86_400;

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
pub struct Candle {
    pub t: i64,
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
    pub v: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Timeframe {
    Day,
    Week,
    Month,
}

impl Timeframe {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "1d" => Some(Self::Day),
            "1w" => Some(Self::Week),
            "1M" => Some(Self::Month),
            _ => None,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Day => "1d",
            Self::Week => "1w",
            Self::Month => "1M",
        }
    }
    fn step(self) -> i64 {
        match self {
            Self::Day => DAY,
            Self::Week => 7 * DAY,
            Self::Month => 30 * DAY,
        }
    }
}

fn utc_date(t: i64) -> Date {
    Timestamp::from_second(t).unwrap_or(Timestamp::UNIX_EPOCH).to_zoned(TimeZone::UTC).date()
}

fn day_start(d: Date) -> i64 {
    d.to_zoned(TimeZone::UTC).map(|z| z.timestamp().as_second()).unwrap_or(0)
}

fn bucket(candles: &[Candle], key_of: impl Fn(i64) -> i64) -> Vec<Candle> {
    let mut groups: BTreeMap<i64, Candle> = BTreeMap::new();
    for candle in candles {
        let key = key_of(candle.t);
        match groups.get_mut(&key) {
            None => {
                groups.insert(key, Candle { t: key, ..*candle });
            }
            Some(prev) => {
                prev.h = prev.h.max(candle.h);
                prev.l = prev.l.min(candle.l);
                prev.c = candle.c;
                prev.v += candle.v;
            }
        }
    }
    groups.into_values().collect()
}

fn week_open(t: i64) -> i64 {
    let d = utc_date(t);
    day_start(d) - i64::from(d.weekday().to_monday_zero_offset()) * DAY
}

fn month_open(t: i64) -> i64 {
    let d = utc_date(t);
    Date::new(d.year(), d.month(), 1).map(day_start).unwrap_or(t)
}

pub fn closed_weeks(candles: &[Candle], now_ms: i64) -> Vec<Candle> {
    let now = now_ms.div_euclid(1000);
    bucket(candles, week_open).into_iter().filter(|c| c.t + 7 * DAY <= now).collect()
}

pub fn closed_months(candles: &[Candle], now_ms: i64) -> Vec<Candle> {
    let now = now_ms.div_euclid(1000);
    bucket(candles, month_open)
        .into_iter()
        .filter(|c| {
            let d = utc_date(c.t);
            let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
            Date::new(y, m, 1).map(|n| day_start(n) <= now).unwrap_or(false)
        })
        .collect()
}

pub fn read_ohlcv_list(body: &Value) -> Result<Vec<Candle>, String> {
    let data = body.get("data").ok_or("OHLCV sin data.")?;
    let attributes = data.get("attributes").ok_or("OHLCV sin attributes.")?;
    let list = attributes.get("ohlcv_list").and_then(Value::as_array).ok_or("OHLCV sin ohlcv_list.")?;
    let mut candles = Vec::new();
    for row in list {
        let Some(row) = row.as_array().filter(|r| r.len() >= 6) else { continue };
        let n = |i: usize| row[i].as_f64().or_else(|| row[i].as_str().and_then(|s| s.trim().parse().ok()));
        let (Some(t), Some(o), Some(h), Some(l), Some(c), Some(v)) = (n(0), n(1), n(2), n(3), n(4), n(5)) else { continue };
        if ![t, o, h, l, c, v].iter().all(|x| x.is_finite()) {
            continue;
        }
        if h < o.max(c).max(l) || l > o.min(c).min(h) {
            continue;
        }
        candles.push(Candle { t: t as i64, o, h, l, c, v });
    }
    if candles.is_empty() {
        return Err("OHLCV vacío.".into());
    }
    Ok(candles)
}

pub fn closed_candles(mut candles: Vec<Candle>, now_ms: i64, step_sec: i64) -> Vec<Candle> {
    let now_sec = now_ms.div_euclid(1000);
    candles.retain(|c| c.t + step_sec <= now_sec);
    candles.sort_by_key(|c| c.t);
    candles
}

pub fn is_base58_address(s: &str) -> bool {
    (32..=44).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() && !matches!(b, b'0' | b'O' | b'I' | b'l'))
}

type PoolCache = Mutex<Vec<(String, Instant, String, String)>>;
static POOLS: PoolCache = Mutex::new(Vec::new());

fn cg_error(e: crate::cg::CgError) -> ApiError {
    ApiError::from(e)
}

fn fail(message: &str) -> ApiError {
    ApiError { status: 502, message: message.into() }
}

async fn pool_for_coin(cg: &Cg, coin_id: &str) -> Result<(String, String), ApiError> {
    {
        let cache = POOLS.lock().unwrap();
        if let Some((_, at, address, label)) = cache.iter().find(|(id, ..)| id == coin_id) {
            if at.elapsed() < Duration::from_secs(5 * 60) {
                return Ok((address.clone(), label.clone()));
            }
        }
    }
    let coin = cg
        .get(
            &format!("/coins/{}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false", encode_uri_component(coin_id)),
            Duration::from_secs(5 * 60),
        )
        .await
        .map_err(cg_error)?;
    let listed = coin.pointer("/platforms/solana").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let mint = listed.unwrap_or_else(|| if coin_id == "solana" { "So11111111111111111111111111111111111111112".into() } else { String::new() });
    if mint.is_empty() {
        return Err(fail("This coin has no Solana address."));
    }
    let body = cg
        .get(&format!("/onchain/networks/solana/tokens/{}/pools?page=1", encode_uri_component(&mint)), Duration::from_secs(5 * 60))
        .await
        .map_err(cg_error)?;
    let wanted = format!("solana_{mint}");
    let mut ranked: Vec<(String, String, f64)> = body
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let address = row.pointer("/attributes/address").and_then(Value::as_str).unwrap_or("").to_string();
            let label = row.pointer("/attributes/name").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(coin_id).to_string();
            let reserve = row
                .pointer("/attributes/reserve_in_usd")
                .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
                .unwrap_or(f64::NAN);
            let base = row.pointer("/relationships/base_token/data/id").and_then(Value::as_str) == Some(wanted.as_str());
            (base && !address.is_empty() && reserve > 0.0).then_some((address, label, reserve))
        })
        .collect();
    ranked.sort_by(|a, b| b.2.total_cmp(&a.2));
    ranked.truncate(4);
    for (address, label, _) in ranked {
        let path = format!("/onchain/networks/solana/pools/{address}/ohlcv/day?aggregate=1&limit=30&currency=usd&token=base");
        let enough = match cg.get(&path, Duration::from_secs(60)).await {
            Ok(payload) => read_ohlcv_list(&payload).map(|l| closed_candles(l, cg.now_ms(), DAY).len() >= 20).unwrap_or(false),
            Err(_) => false,
        };
        if !enough {
            continue;
        }
        let mut cache = POOLS.lock().unwrap();
        cache.retain(|(id, ..)| id != coin_id);
        cache.push((coin_id.to_string(), Instant::now(), address.clone(), label.clone()));
        return Ok((address, label));
    }
    Err(fail("This coin has no Solana pool with a closed tape."))
}

#[derive(Serialize)]
struct Reading {
    side: Option<&'static str>,
    score: u32,
}

#[derive(Serialize)]
struct Shadow {
    label: &'static str,
    points: Vec<Value>,
    note: &'static str,
}

#[derive(Serialize)]
struct Paint {
    marks: Vec<Value>,
    boxes: Vec<Value>,
    band: Option<Value>,
    shadow: Shadow,
}

#[derive(Serialize)]
pub struct TapeBody {
    address: String,
    label: String,
    tf: &'static str,
    step: i64,
    note: String,
    candles: Vec<Candle>,
    reading: Reading,
    paint: Paint,
}

pub async fn load_tape(cg: &Cg, pool: &str, coin: &str, tf: Timeframe, label: &str) -> Result<TapeBody, ApiError> {
    let now = cg.now_ms();
    let (mut address, mut name) = (pool.to_string(), if label.is_empty() { "pool".to_string() } else { label.to_string() });
    if !coin.is_empty() {
        let (a, l) = pool_for_coin(cg, coin).await?;
        address = a;
        name = l;
    }
    if !is_base58_address(&address) {
        return Err(fail("No Solana pool on this name."));
    }
    let limit = if tf == Timeframe::Day { 240 } else { 1000 };
    let path = format!("/onchain/networks/solana/pools/{address}/ohlcv/day?aggregate=1&limit={limit}&currency=usd&token=base");
    let body = cg.get(&path, Duration::from_secs(60)).await.map_err(cg_error)?;
    let daily = closed_candles(read_ohlcv_list(&body).map_err(|m| fail(&m))?, now, DAY);
    let candles = match tf {
        Timeframe::Week => closed_weeks(&daily, now),
        Timeframe::Month => closed_months(&daily, now),
        Timeframe::Day => daily,
    };
    if candles.is_empty() {
        return Err(fail("Not enough closed candles."));
    }
    let note = if candles.len() < 20 {
        format!("{} closed {}. A side needs 20.", candles.len(), if candles.len() == 1 { "candle" } else { "candles" })
    } else {
        "Solana pool tape. Not the NYSE tape.".to_string()
    };
    Ok(TapeBody {
        address,
        label: name,
        tf: tf.label(),
        step: tf.step(),
        note,
        candles,
        reading: Reading { side: None, score: 0 },
        paint: Paint { marks: Vec::new(), boxes: Vec::new(), band: None, shadow: Shadow { label: "", points: Vec::new(), note: "" } },
    })
}

#[cfg(test)]
mod ported_tests {
    use super::*;

    fn day(t: i64, c: f64) -> Candle {
        Candle { t, o: c, h: c + 2.0, l: c - 2.0, c, v: 1.0 }
    }

    #[test]
    fn a_week_keeps_the_first_open_the_last_close_and_drops_the_open_week() {
        let monday = 1_793_577_600; // 2026-11-02T00:00Z, a Monday
        let days: Vec<Candle> = (0..10).map(|i| day(monday + i * DAY, 10.0 + i as f64)).collect();
        let now = (monday + 8 * DAY) * 1000;
        let weeks = closed_weeks(&days, now);
        assert_eq!(weeks.len(), 1);
        assert_eq!(weeks[0].o, 10.0);
        assert_eq!(weeks[0].c, 16.0);
        assert_eq!(weeks[0].h, 18.0);
        assert_eq!(weeks[0].l, 8.0);
        assert_eq!(weeks[0].v, 7.0);
    }

    #[test]
    fn a_month_rolls_the_daily_candles_and_drops_the_open_month() {
        let november = 1_793_491_200; // 2026-11-01T00:00Z
        let december = 1_796_083_200; // 2026-12-01T00:00Z
        let days = [day(november, 5.0), day(november + 10 * DAY, 8.0), day(december + DAY, 12.0)];
        let now = (december + 2 * DAY) * 1000;
        let months = closed_months(&days, now);
        assert_eq!(months.len(), 1);
        assert_eq!(months[0].o, 5.0);
        assert_eq!(months[0].c, 8.0);
        assert_eq!(months[0].v, 2.0);
    }

    #[test]
    fn ohlcv_rows_come_out_oldest_first_and_the_open_day_is_dropped() {
        let now = 1_700_000_000_000;
        let open = now / 1000 - 10;
        let body = serde_json::json!({"data": {"attributes": {"ohlcv_list": [
            [open, 3, 4, 2, 3.5, 9],
            [open - DAY, 2, 3, 1, 2.5, 8],
            [open - DAY * 2, 1, 2, 0.5, 1.5, 7],
        ]}}});
        let closed = closed_candles(read_ohlcv_list(&body).unwrap(), now, DAY);
        assert_eq!(closed.iter().map(|c| c.t).collect::<Vec<_>>(), vec![open - DAY * 2, open - DAY]);
        assert_eq!(closed[0].c, 1.5);
    }

    #[test]
    fn a_pool_response_without_ohlcv_list_is_an_error() {
        assert!(read_ohlcv_list(&serde_json::json!({"data": {"attributes": {}}})).unwrap_err().contains("ohlcv_list"));
    }

    #[test]
    fn pool_addresses_are_base58() {
        assert!(is_base58_address("Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE"));
        assert!(!is_base58_address("../../x"));
        assert!(!is_base58_address("0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"));
    }
}
