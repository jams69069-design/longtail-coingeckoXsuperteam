//! The desk: Off-Hours Gap Monitor assets and Treasury Risk Score companies.
//! Mirrors the former `desk.ts`; same endpoints, TTLs, concurrency (4 assets,
//! 3 coins) and JSON shape.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};

use jiff::{civil, tz::TimeZone, Timestamp};
use futures::{
    future::{join_all, BoxFuture},
    FutureExt,
};
use serde::Serialize;
use serde_json::Value;

use crate::{
    cg::{Cg, CgError},
    score::{real_vol, treasury_score, Drivers, ScoreInput},
    session::{in_regular_session, last_session_close, last_weekend_open, nearest, nearest_within, weekend_points, Side},
    snapshots::iso,
};

const ASSET_LIMIT: usize = 8;
/// RWA ids always in the desk, in addition to the top `ASSET_LIMIT` by volume (tokenized MSTR and COIN, the
/// two listed companies the treasury and Monday-check stories need). Fetched with `ids=`.
pub const PINNED_RWAS: [&str; 2] = ["microstrategy", "coinbase"];
/// Prefix of the request that fetches the pinned rows. Snapshots recorded by older code lack it, which
/// is how the parity test tells which desk logic produced a stored desk.
pub const PINNED_REQUEST_PREFIX: &str = "/rwas/markets?ids=";
/// Minimum off-session trades (within the last page of trades) for a Monday check to count.
pub const MIN_TRADES_OFF: u64 = 20;
/// How far from its target hour a weekend price point may be and still count.
const POINT_TOLERANCE_MS: f64 = 3_600_000.0;

pub(crate) fn mins(n: u64) -> Duration {
    Duration::from_secs(n * 60)
}

#[derive(Serialize, Debug, Clone)]
pub struct Issuer {
    pub name: String,
    pub price: f64,
    pub parity: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub ticker: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    pub session_close: f64,
    pub price_now: f64,
    pub liquidity_off: f64,
    pub liquidity_session: f64,
    pub trades_off: u64,
    pub trades_session: u64,
    pub trades_known: bool,
    pub weekend_implied: Option<f64>,
    pub monday_open: Option<f64>,
    pub issuers: Vec<Issuer>,
    pub spark: Vec<f64>,
    pub gap: f64,
    pub liquidity: f64,
    pub trade_ratio: f64,
    pub parity_span: f64,
    pub monday_check: Option<f64>,
    pub enough: bool,
    pub api_url: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Company {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub kind: &'static str,
    pub coin: &'static str,
    pub entry: f64,
    pub price: f64,
    pub vol30: f64,
    pub crypto_value: f64,
    pub entity_value: Option<f64>,
    pub market_cap: Option<f64>,
    pub holdings30d: i64,
    pub flow_known: bool,
    pub mnav_known: bool,
    pub cushion: Option<f64>,
    pub sigma: Option<f64>,
    pub exposure: Option<f64>,
    pub mnav: Option<f64>,
    pub drivers: Drivers,
    pub score: Option<i64>,
    pub flow: Option<f64>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Desk {
    pub source: &'static str,
    pub fetched_at: String,
    pub assets: Vec<Asset>,
    pub companies: Vec<Company>,
}

/// `mapPool`: `limit` workers pull indices `0..len`; results come back in index order.
pub async fn map_pool<'a, R, F>(len: usize, limit: usize, run: F) -> Vec<R>
where
    F: Fn(usize) -> BoxFuture<'a, R>,
{
    let cursor = AtomicUsize::new(0);
    let out: Mutex<Vec<Option<R>>> = Mutex::new((0..len).map(|_| None).collect());
    let worker = || async {
        loop {
            let i = cursor.fetch_add(1, Ordering::SeqCst);
            if i >= len {
                break;
            }
            let result = run(i).await;
            out.lock().unwrap()[i] = Some(result);
        }
    };
    join_all((0..limit.min(len)).map(|_| worker())).await;
    out.into_inner().unwrap().into_iter().flatten().collect()
}

/// `encodeURIComponent`.
fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn same_unit(price: f64, reference: f64) -> bool {
    if !price.is_finite() || price <= 0.0 || !reference.is_finite() || reference <= 0.0 {
        return false;
    }
    let ratio = price / reference;
    ratio > 0.4 && ratio < 2.5
}

pub fn pairs(v: Option<&Value>) -> Vec<(f64, f64)> {
    v.and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|p| {
                    let p = p.as_array()?;
                    Some((p.first()?.as_f64()?, p.get(1)?.as_f64()?))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_ms(s: &str) -> Option<i64> {
    s.parse::<Timestamp>().ok().map(|t| t.as_millisecond()).or_else(|| {
        let dt = s.parse::<civil::DateTime>().ok()?;
        Some(dt.to_zoned(TimeZone::UTC).ok()?.timestamp().as_millisecond())
    })
}

fn trade_time(row: &Value) -> Option<i64> {
    let attrs = row.get("attributes");
    fn pick<'a>(o: Option<&'a Value>, k: &str) -> Option<&'a Value> {
        o.and_then(|v| v.get(k)).filter(|v| !v.is_null())
    }
    let raw = pick(attrs, "block_timestamp")
        .or_else(|| pick(Some(row), "block_timestamp"))
        .or_else(|| pick(attrs, "timestamp"))
        .or_else(|| pick(Some(row), "timestamp"))?;
    let s = raw.as_str()?;
    if s.is_empty() {
        return None;
    }
    parse_ms(s)
}

fn median(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = sorted.len() / 2;
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len().is_multiple_of(2) { (sorted[mid - 1] + sorted[mid]) / 2.0 } else { sorted[mid] }
}

struct Volumes {
    off: f64,
    session: f64,
    ratio: f64,
}

fn volume_split(points: &[(f64, f64)]) -> Volumes {
    let (mut session, mut session_count, mut off, mut off_count) = (0.0, 0u32, 0.0, 0u32);
    for &(time, value) in points {
        if !value.is_finite() {
            continue;
        }
        if in_regular_session(time as i64) {
            session += value;
            session_count += 1;
        } else {
            off += value;
            off_count += 1;
        }
    }
    if session_count == 0 || off_count == 0 {
        return Volumes { off: 0.0, session: 0.0, ratio: 0.0 };
    }
    let off_avg = off / off_count as f64;
    let session_avg = session / session_count as f64;
    Volumes { off: off_avg, session: session_avg, ratio: if session_avg == 0.0 { 0.0 } else { off_avg / session_avg } }
}

fn truthy(n: f64) -> bool {
    n != 0.0 && !n.is_nan()
}

#[derive(Debug, PartialEq, Eq)]
pub struct TradeCounts {
    pub off: u64,
    pub session: u64,
    pub known: bool,
}

/// Trade timestamps (epoch ms) per Solana mint: `None` when that request failed, `Some` (possibly empty)
/// when it succeeded. Counts are summed over all mints; `known` means at least one request succeeded,
/// so an answered-but-empty trade list is a known zero, not a missing value.
pub fn trade_counts(per_mint: &[Option<Vec<i64>>]) -> TradeCounts {
    let mut counts = TradeCounts { off: 0, session: 0, known: false };
    for times in per_mint.iter().flatten() {
        counts.known = true;
        let session = times.iter().filter(|t| in_regular_session(**t)).count() as u64;
        counts.session += session;
        counts.off += times.len() as u64 - session;
    }
    counts
}

/// A Monday check only counts with a computed check, a known trade count and at least `MIN_TRADES_OFF` off-session trades.
pub fn is_enough(has_monday_check: bool, trades_known: bool, trades_off: u64) -> bool {
    has_monday_check && trades_known && trades_off >= MIN_TRADES_OFF
}

async fn build_asset(cg: &Cg, market: &Value) -> Option<Asset> {
    let price_now = market.pointer("/tokenized_market_data/current_price").and_then(Value::as_f64)?;
    if !price_now.is_finite() || price_now <= 0.0 {
        return None;
    }
    let id = market.get("id").and_then(Value::as_str)?;
    let symbol = market.get("symbol").and_then(Value::as_str)?;
    let chart_path = format!("/rwas/{id}/market_chart?days=8&interval=hourly");
    let detail_path = format!("/rwas/{id}?tokens=true");
    let (detail, chart) = tokio::join!(cg.get(&detail_path, mins(5)), cg.get(&chart_path, mins(5)));
    let (detail, chart) = (detail.ok(), chart.ok());
    let prices = pairs(chart.as_deref().and_then(|c| c.get("tokenized_prices")));
    let now = cg.now_ms();
    let session_close = nearest(&prices, last_session_close(now) as f64, Side::Before).unwrap_or(price_now);
    // Latest weekend: implied price at Sunday 23:00 ET, "open" proxy at 10:00 ET on the first trading day.
    let weekend = last_weekend_open(now).and_then(weekend_points);
    let weekend_implied = weekend.and_then(|w| nearest_within(&prices, w.sunday as f64, Side::Before, POINT_TOLERANCE_MS));
    let monday_open = weekend.and_then(|w| nearest_within(&prices, w.monday as f64, Side::After, POINT_TOLERANCE_MS));
    let monday_check = match (weekend_implied, monday_open) {
        (Some(w), Some(m)) if w > 0.0 => Some((100.0 * (m - w)) / w),
        _ => None,
    };
    let volumes = volume_split(&pairs(chart.as_deref().and_then(|c| c.get("tokenized_total_volumes"))));
    let tokens: Vec<&Value> = detail
        .as_deref()
        .and_then(|d| d.get("tokens"))
        .and_then(Value::as_array)
        .map(|a| a.iter().collect())
        .unwrap_or_default();
    // Every Solana mint of the asset, once each; trades of all of them are summed.
    let mut mints: Vec<&str> = Vec::new();
    for t in &tokens {
        if let Some(m) = t.pointer("/platforms/solana").and_then(Value::as_str).filter(|s| !s.is_empty())
            && !mints.contains(&m)
        {
            mints.push(m);
        }
    }
    let per_mint: Vec<Option<Vec<i64>>> = join_all(mints.iter().map(|address| async move {
        let trades = cg.get(&format!("/onchain/networks/solana/tokens/{address}/trades"), mins(5)).await.ok()?;
        Some(trades.get("data").and_then(Value::as_array).map(|rows| rows.iter().filter_map(trade_time).collect()).unwrap_or_default())
    }))
    .await;
    let counts = trade_counts(&per_mint);
    let (trades_off, trades_session, trades_known) = (counts.off, counts.session, counts.known);
    let token_ids: Vec<&str> = tokens.iter().filter_map(|t| t.get("id").and_then(Value::as_str)).filter(|s| !s.is_empty()).collect();
    let markets = if token_ids.is_empty() {
        None
    } else {
        let path = format!("/coins/markets?vs_currency=usd&ids={}&per_page=250&precision=full", encode_uri_component(&token_ids.join(",")));
        cg.get(&path, Duration::from_secs(90)).await.ok()
    };
    let mut price_by_id: HashMap<&str, f64> = HashMap::new();
    for row in markets.as_deref().and_then(Value::as_array).into_iter().flatten() {
        if let Some(row_id) = row.get("id").and_then(Value::as_str) {
            match row.get("current_price").and_then(Value::as_f64) {
                Some(p) => price_by_id.insert(row_id, p),
                None => price_by_id.remove(row_id),
            };
        }
    }
    // Issuers keep first-seen order; a closer price replaces an earlier one with the same name.
    let mut by_name: Vec<(String, f64)> = Vec::new();
    for token in &tokens {
        let Some(price) = token.get("id").and_then(Value::as_str).and_then(|i| price_by_id.get(i)).copied() else { continue };
        if !price.is_finite() || !same_unit(price, price_now) {
            continue;
        }
        let name = token
            .pointer("/issuer_details/name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| token.get("name").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        match by_name.iter_mut().find(|(n, _)| *n == name) {
            Some(prev) => {
                if (price - price_now).abs() < (prev.1 - price_now).abs() {
                    prev.1 = price;
                }
            }
            None => by_name.push((name, price)),
        }
    }
    let priced = if by_name.is_empty() { vec![("Agregado".to_string(), price_now)] } else { by_name };
    let mid = median(&priced.iter().map(|(_, p)| *p).collect::<Vec<_>>());
    let issuers: Vec<Issuer> = priced
        .into_iter()
        .map(|(name, price)| Issuer { name, price, parity: if mid == 0.0 { 0.0 } else { (100.0 * (price - mid)) / mid } })
        .collect();
    let gap = (100.0 * (price_now - session_close)) / session_close;
    let spark_all: Vec<f64> = if prices.is_empty() { vec![session_close, price_now] } else { prices.iter().map(|p| p.1).collect() };
    let spark = spark_all[spark_all.len().saturating_sub(12)..].to_vec();
    let enough = is_enough(monday_check.is_some(), trades_known, trades_off);
    let tv = market.pointer("/tokenized_market_data/total_volume").and_then(Value::as_f64);
    let liquidity_session = if truthy(volumes.session) {
        volumes.session
    } else {
        tv.filter(|v| truthy(*v)).unwrap_or(1.0)
    };
    let kind = match market.get("asset_type").and_then(Value::as_str) {
        Some("stock") => Some("Stock"),
        Some("etf") => Some("ETF"),
        Some("commodity") => Some("Commodity"),
        _ => None,
    };
    Some(Asset {
        id: id.to_string(),
        ticker: symbol.to_uppercase(),
        name: market.get("name").and_then(Value::as_str).map(str::to_string),
        kind,
        session_close,
        price_now,
        liquidity_off: volumes.off,
        liquidity_session,
        trades_off,
        trades_session: if trades_known { trades_session } else { 0 },
        trades_known,
        weekend_implied,
        monday_open,
        parity_span: issuers.iter().fold(0.0, |max: f64, i| max.max(i.parity.abs())),
        issuers,
        spark,
        gap,
        liquidity: volumes.ratio,
        trade_ratio: if trades_session == 0 { 0.0 } else { trades_off as f64 / trades_session as f64 },
        monday_check,
        enough,
        api_url: format!("{}{}", cg.origin(), chart_path),
    })
}

async fn coin_vol(cg: &Cg, coin_id: &str) -> Option<f64> {
    let chart = cg.get(&format!("/coins/{coin_id}/market_chart?vs_currency=usd&days=30&interval=daily"), mins(10)).await.ok()?;
    let prices: Vec<f64> = chart
        .get("prices")
        .and_then(Value::as_array)
        .map(|rows| rows.iter().map(|p| p.get(1).and_then(Value::as_f64).unwrap_or(f64::NAN)).collect())
        .unwrap_or_default();
    real_vol(&prices)
}

fn slug(s: &str) -> String {
    let mut out = String::new();
    let mut in_run = false;
    for c in s.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('-');
            in_run = true;
        }
    }
    out
}

const COINS: [(&str, &str); 3] = [("bitcoin", "BTC"), ("ethereum", "ETH"), ("solana", "SOL")];
const DAY_MS: i64 = 86_400_000;

type Candidate = (Value, &'static str, &'static str);

/// Top treasury holders per coin, the same two per coin the desk has always shown.
async fn candidates(cg: &Cg) -> Vec<Candidate> {
    let lists = map_pool(COINS.len(), 3, |i| async move {
        let (id, symbol) = COINS[i];
        let body = cg.get(&format!("/companies/public_treasury/{id}?per_page=20"), mins(5)).await.ok();
        let picked: Vec<Value> = body
            .as_deref()
            .and_then(|b| b.get("companies"))
            .and_then(Value::as_array)
            .map(|rows| {
                rows.iter()
                    .filter(|c| {
                        ["total_holdings", "total_current_value_usd", "total_entry_value_usd"]
                            .iter()
                            .all(|k| c.get(k).and_then(Value::as_f64).unwrap_or(0.0) > 0.0)
                    })
                    .take(2)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        picked.into_iter().map(|c| (c, symbol, id)).collect::<Vec<_>>()
    }
    .boxed())
    .await;
    lists.into_iter().flatten().collect()
}

/// CoinGecko entity id for a listed company, matched on the exchange symbol (`MSTR.US`).
async fn entity_id(cg: &Cg, symbol: &str) -> Option<String> {
    let list = cg.get("/entities/list?entity_type=company&per_page=250&page=1", Duration::from_secs(6 * 3600)).await.ok()?;
    list.as_array()?.iter().find(|e| e.get("symbol").and_then(Value::as_str) == Some(symbol))?.get("id")?.as_str().map(str::to_string)
}

/// Transactions of one entity for one coin, newest first. `None` when CoinGecko has no answer.
async fn transactions(cg: &Cg, company: &Value, coin_id: &str) -> Option<Vec<Value>> {
    let symbol = company.get("symbol").and_then(Value::as_str)?;
    let entity = entity_id(cg, symbol).await?;
    transactions_of(cg, &entity, coin_id).await
}

async fn transactions_of(cg: &Cg, entity: &str, coin_id: &str) -> Option<Vec<Value>> {
    let path = format!("/public_treasury/{entity}/transaction_history?coin_ids={coin_id}&per_page=250&order=date_desc");
    let body = cg.get(&path, mins(10)).await.ok()?;
    Some(body.get("transactions")?.as_array()?.clone())
}

/// CoinGecko's `m_nav` and `total_treasury_value_usd` for an entity (`/public_treasury/{entity_id}`).
/// Either is `None` when missing or not positive (`m_nav` is null for some companies).
async fn treasury_valuation(cg: &Cg, entity: &str) -> (Option<f64>, Option<f64>) {
    let Ok(body) = cg.get(&format!("/public_treasury/{entity}"), mins(10)).await else { return (None, None) };
    let positive = |k: &str| body.get(k).and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0);
    (positive("m_nav"), positive("total_treasury_value_usd"))
}

/// Company value implied by CoinGecko's mNAV: mNAV is market cap over the entity's total treasury value,
/// so market cap = `m_nav × total_treasury_value_usd`. `None` unless both are known.
pub fn implied_market_cap(m_nav: Option<f64>, total_treasury_value: Option<f64>) -> Option<f64> {
    match (m_nav, total_treasury_value) {
        (Some(m), Some(t)) if m > 0.0 && t > 0.0 => Some(m * t),
        _ => None,
    }
}

/// Net change in holdings over the 30 days before `now_ms`, and that change as a share of the holdings
/// 30 days ago. Selling is negative. `None` when the starting holdings are not positive.
pub fn flow_30d(txs: &[Value], now_ms: i64, holdings_now: f64) -> Option<(i64, f64)> {
    let net: f64 = txs
        .iter()
        .filter(|t| t.get("date").and_then(Value::as_f64).is_some_and(|d| d >= (now_ms - 30 * DAY_MS) as f64 && d <= now_ms as f64))
        .filter_map(|t| t.get("holding_net_change").and_then(Value::as_f64))
        .sum::<f64>()
        + 0.0; // an empty sum is -0.0; keep the JSON free of it
    let start = holdings_now - net;
    (start > 0.0).then(|| (net.round() as i64, net / start))
}

struct Extra {
    history: Option<Vec<Value>>,
    m_nav: Option<f64>,
    treasury_value: Option<f64>,
}

async fn build_companies(cg: &Cg) -> Vec<Company> {
    let vols = map_pool(COINS.len(), 3, |i| async move { coin_vol(cg, COINS[i].0).await }.boxed()).await;
    let lists = candidates(cg).await;
    let listed = &lists;
    let extras = map_pool(lists.len(), 3, |i| async move {
        let (company, _, coin_id) = &listed[i];
        let symbol = company.get("symbol").and_then(Value::as_str);
        let Some(entity) = (match symbol {
            Some(sym) => entity_id(cg, sym).await,
            None => None,
        }) else {
            return Extra { history: None, m_nav: None, treasury_value: None };
        };
        let (history, (m_nav, treasury_value)) = tokio::join!(transactions_of(cg, &entity, coin_id), treasury_valuation(cg, &entity));
        Extra { history, m_nav, treasury_value }
    }
    .boxed())
    .await;
    let mut out = Vec::new();
    for ((company, coin, coin_id), extra) in lists.into_iter().zip(extras) {
        let history = extra.history;
        let num = |k: &str| company.get(k).and_then(Value::as_f64).unwrap_or(0.0);
        let (holdings, current, entry_value) = (num("total_holdings"), num("total_current_value_usd"), num("total_entry_value_usd"));
        if holdings <= 0.0 || current <= 0.0 || entry_value <= 0.0 {
            continue;
        }
        let price = current / holdings;
        let entry = entry_value / holdings;
        // Company value: implied by CoinGecko's m_nav when published, else the list's market cap.
        let market_cap = implied_market_cap(extra.m_nav, extra.treasury_value)
            .or_else(|| company.get("market_cap").and_then(Value::as_f64).filter(|m| *m > 0.0));
        let vol = COINS.iter().position(|(id, _)| *id == coin_id).and_then(|i| vols[i]);
        let flow = history.as_deref().and_then(|txs| flow_30d(txs, cg.now_ms(), holdings));
        let scored = treasury_score(&ScoreInput { entry, price, vol30: vol, crypto_value: current, entity_value: market_cap, m_nav: extra.m_nav, flow: flow.map(|f| f.1) });
        let symbol = company.get("symbol").and_then(Value::as_str).unwrap_or("undefined");
        out.push(Company {
            id: slug(&format!("{symbol}-{coin}")),
            name: company.get("name").and_then(Value::as_str).map(str::to_string),
            kind: "Company",
            coin,
            entry,
            price,
            vol30: vol.unwrap_or(0.0),
            crypto_value: current,
            entity_value: market_cap,
            market_cap,
            holdings30d: flow.map_or(0, |f| f.0),
            flow_known: flow.is_some(),
            mnav_known: scored.mnav.is_some(),
            cushion: scored.cushion,
            sigma: scored.sigma,
            exposure: scored.exposure,
            mnav: scored.mnav,
            drivers: scored.drivers,
            score: scored.score.is_finite().then_some(scored.score as i64),
            flow: flow.map(|f| f.1),
        });
    }
    out
}

/// Rows for the desk: the top `ASSET_LIMIT` RWAs by volume, then the pinned ones (skipping any already there).
/// The pinned request failing only drops the pinned rows.
pub async fn desk_markets(cg: &Cg) -> Result<Vec<Value>, CgError> {
    let markets = cg
        .get(&format!("/rwas/markets?order=volume_desc&per_page={ASSET_LIMIT}&page=1&sparkline=false"), Duration::from_secs(60))
        .await?;
    let mut rows: Vec<Value> = markets
        .as_array()
        .ok_or_else(|| CgError::new(None, "CoinGecko devolvió un formato inesperado en /rwas/markets."))?
        .iter()
        .take(ASSET_LIMIT)
        .cloned()
        .collect();
    let pinned_path = format!("{PINNED_REQUEST_PREFIX}{}&per_page=250&page=1&sparkline=false", PINNED_RWAS.join(","));
    if let Ok(pinned) = cg.get(&pinned_path, Duration::from_secs(60)).await {
        for id in PINNED_RWAS {
            let found = pinned.as_array().into_iter().flatten().find(|m| m.get("id").and_then(Value::as_str) == Some(id));
            if let Some(row) = found
                && !rows.iter().any(|r| r.get("id").and_then(Value::as_str) == Some(id))
            {
                rows.push(row.clone());
            }
        }
    }
    Ok(rows)
}

pub async fn build_desk(cg: &Cg) -> Result<Desk, CgError> {
    let rows = desk_markets(cg).await?;
    let built = map_pool(rows.len(), 4, |i| build_asset(cg, &rows[i]).boxed()).await;
    let assets: Vec<Asset> = built.into_iter().flatten().collect();
    let companies = build_companies(cg).await;
    // Recorded as snapshot endpoints; not part of the desk (schema and parity stay on v1).
    crate::insights::fetch(cg).await;
    Ok(Desk { source: "coingecko", fetched_at: iso(cg.now_ts()), assets, companies })
}

/// Solana mints of the tokenized assets in the desk, so a wallet view can join balances to gaps.
/// Reuses the cached market and detail responses; adds no new CoinGecko endpoints.
pub async fn build_mints(cg: &Cg) -> Result<Vec<serde_json::Value>, CgError> {
    let ids: Vec<String> = desk_markets(cg).await?.iter().filter_map(|m| m.get("id").and_then(Value::as_str).map(str::to_string)).collect();
    let idr = &ids;
    let details = map_pool(ids.len(), 4, |i| async move { cg.get(&format!("/rwas/{}?tokens=true", idr[i]), mins(5)).await }.boxed()).await;
    let mut out = Vec::new();
    for (id, detail) in ids.iter().zip(details) {
        let Ok(detail) = detail else { continue };
        for token in detail.get("tokens").and_then(Value::as_array).into_iter().flatten() {
            let Some(mint) = token.pointer("/platforms/solana").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };
            out.push(serde_json::json!({
                "assetId": id,
                "tokenId": token.get("id"),
                "symbol": token.get("symbol"),
                "issuer": token.pointer("/issuer_details/name"),
                "mint": mint,
            }));
        }
    }
    Ok(out)
}

/// Purchases and sales of one company, for the treasury timeline. `None` if the company or its history is unknown.
pub async fn build_timeline(cg: &Cg, company_id: &str) -> Option<Value> {
    for (company, coin, coin_id) in candidates(cg).await {
        let symbol = company.get("symbol").and_then(Value::as_str).unwrap_or("undefined");
        if slug(&format!("{symbol}-{coin}")) != company_id {
            continue;
        }
        let txs = transactions(cg, &company, coin_id).await?;
        let holdings = company.get("total_holdings").and_then(Value::as_f64).unwrap_or(0.0);
        let flow = flow_30d(&txs, cg.now_ms(), holdings);
        let rows: Vec<Value> = txs
            .iter()
            .take(60)
            .filter_map(|t| {
                let date = t.get("date")?.as_f64()? as i64;
                Some(serde_json::json!({
                    "date": iso(Timestamp::from_millisecond(date).ok()?),
                    "type": t.get("type"),
                    "change": t.get("holding_net_change"),
                    "valueUsd": t.get("transaction_value_usd"),
                    "balance": t.get("holding_balance"),
                    "averageEntryUsd": t.get("average_entry_value_usd"),
                    "sourceUrl": t.get("source_url"),
                }))
            })
            .collect();
        return Some(serde_json::json!({
            "id": company_id,
            "coin": coin,
            "net30d": flow.map(|f| f.0),
            "flow30d": flow.map(|f| f.1),
            "transactions": rows,
        }));
    }
    None
}

#[cfg(test)]
mod flow_tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    fn tx(days_ago: i64, change: f64) -> Value {
        json!({"date": (NOW - days_ago * DAY_MS) as f64, "holding_net_change": change})
    }

    #[test]
    fn buys_and_sells_in_the_window_net_out_against_the_starting_holdings() {
        let txs = [tx(2, 100.0), tx(10, -50.0)];
        // holdings now 1050, so 1000 thirty days ago and the net change is +50 = +5%.
        let (net, flow) = flow_30d(&txs, NOW, 1050.0).unwrap();
        assert_eq!(net, 50);
        assert!((flow - 0.05).abs() < 1e-12);
    }

    #[test]
    fn transactions_older_than_thirty_days_are_ignored() {
        let txs = [tx(31, -500.0), tx(29, -10.0)];
        let (net, flow) = flow_30d(&txs, NOW, 990.0).unwrap();
        assert_eq!(net, -10);
        assert!((flow + 0.01).abs() < 1e-12);
    }

    #[test]
    fn no_recent_transactions_is_a_known_zero_flow() {
        assert_eq!(flow_30d(&[tx(90, 5.0)], NOW, 100.0), Some((0, 0.0)));
        assert_eq!(flow_30d(&[], NOW, 100.0), Some((0, 0.0)));
        assert!(flow_30d(&[], NOW, 100.0).unwrap().1.is_sign_positive());
    }

    #[test]
    fn non_positive_starting_holdings_give_no_flow() {
        assert_eq!(flow_30d(&[tx(1, 100.0)], NOW, 100.0), None);
    }
}

#[cfg(test)]
mod p0_tests {
    use super::*;
    use crate::session::et_instant;
    use serde_json::json;
    use std::{collections::HashMap, sync::Arc};

    const ORIGIN: &str = "https://pro-api.coingecko.com/api/v3";

    fn ok(v: Value) -> Result<Arc<Value>, CgError> {
        Ok(Arc::new(v))
    }

    fn off_session() -> i64 {
        et_instant(2026, 12, 5, 12, 0) // Saturday
    }

    fn in_session() -> i64 {
        et_instant(2026, 12, 2, 11, 0) // Wednesday
    }

    #[test]
    fn an_answered_but_empty_trade_list_is_a_known_zero() {
        let c = trade_counts(&[Some(vec![])]);
        assert_eq!(c, TradeCounts { off: 0, session: 0, known: true });
        // ... and it still does not make a Monday check count: enough needs trades_off >= 20.
        assert!(!is_enough(true, c.known, c.off));
    }

    #[test]
    fn failed_trade_requests_are_unknown_and_never_enough() {
        let c = trade_counts(&[None, None]);
        assert_eq!(c, TradeCounts { off: 0, session: 0, known: false });
        assert!(!is_enough(true, c.known, 1_000));
        assert_eq!(trade_counts(&[]), TradeCounts { off: 0, session: 0, known: false });
    }

    #[test]
    fn trades_are_summed_over_all_mints_and_a_failed_mint_does_not_hide_the_others() {
        let a = vec![off_session(), off_session() + 1000, in_session()];
        let b = vec![off_session(), in_session(), in_session() + 1000];
        let c = trade_counts(&[Some(a), None, Some(b)]);
        assert_eq!(c, TradeCounts { off: 3, session: 3, known: true });
    }

    #[test]
    fn enough_needs_a_monday_check_known_trades_and_twenty_off_session_trades() {
        assert!(is_enough(true, true, 20));
        assert!(is_enough(true, true, 21));
        assert!(!is_enough(true, true, 19));
        assert!(!is_enough(false, true, 500));
        assert!(!is_enough(true, false, 500));
        assert_eq!(MIN_TRADES_OFF, 20);
    }

    #[test]
    fn implied_market_cap_is_m_nav_times_treasury_value() {
        assert_eq!(implied_market_cap(Some(0.5), Some(10e9)), Some(5e9));
        assert_eq!(implied_market_cap(None, Some(10e9)), None);
        assert_eq!(implied_market_cap(Some(0.5), None), None);
        assert_eq!(implied_market_cap(Some(0.0), Some(10e9)), None);
    }

    fn markets_path() -> String {
        format!("/rwas/markets?order=volume_desc&per_page={ASSET_LIMIT}&page=1&sparkline=false")
    }

    fn pinned_path() -> String {
        format!("{PINNED_REQUEST_PREFIX}{}&per_page=250&page=1&sparkline=false", PINNED_RWAS.join(","))
    }

    fn row(id: &str) -> Value {
        json!({"id": id, "symbol": id})
    }

    fn ids(rows: &[Value]) -> Vec<&str> {
        rows.iter().map(|r| r["id"].as_str().unwrap()).collect()
    }

    #[tokio::test]
    async fn pinned_assets_follow_the_top_rows_without_duplicates() {
        let mut r = HashMap::new();
        r.insert(markets_path(), ok(json!([row("gold"), row("coinbase"), row("nvidia")])));
        r.insert(pinned_path(), ok(json!([row("coinbase"), row("microstrategy")])));
        let cg = Cg::replay(r, 0, ORIGIN);
        let rows = desk_markets(&cg).await.unwrap();
        assert_eq!(ids(&rows), ["gold", "coinbase", "nvidia", "microstrategy"]);
    }

    #[tokio::test]
    async fn a_failed_pinned_request_keeps_the_top_rows_and_a_failed_top_request_fails() {
        let mut r = HashMap::new();
        r.insert(markets_path(), ok(json!([row("gold")])));
        let cg = Cg::replay(r, 0, ORIGIN);
        assert_eq!(ids(&desk_markets(&cg).await.unwrap()), ["gold"]);
        let empty = Cg::replay(HashMap::new(), 0, ORIGIN);
        assert!(desk_markets(&empty).await.is_err());
    }

    #[tokio::test]
    async fn a_company_takes_its_m_nav_and_implied_market_cap_from_the_entity_endpoint() {
        let now = et_instant(2026, 12, 3, 12, 0);
        let mut r = HashMap::new();
        r.insert(
            "/companies/public_treasury/bitcoin?per_page=20".to_string(),
            ok(json!({"companies": [{"symbol": "MSTR.US", "name": "Strategy", "total_holdings": 100.0, "total_current_value_usd": 8e9, "total_entry_value_usd": 6e9}]})),
        );
        r.insert("/entities/list?entity_type=company&per_page=250&page=1".to_string(), ok(json!([{"id": "strategy", "symbol": "MSTR.US"}])));
        r.insert("/public_treasury/strategy".to_string(), ok(json!({"m_nav": 1.6, "total_treasury_value_usd": 10e9})));
        r.insert("/public_treasury/strategy/transaction_history?coin_ids=bitcoin&per_page=250&order=date_desc".to_string(), ok(json!({"transactions": []})));
        r.insert(
            "/coins/bitcoin/market_chart?vs_currency=usd&days=30&interval=daily".to_string(),
            ok(json!({"prices": [[1, 100.0], [2, 110.0], [3, 100.0], [4, 110.0]]})),
        );
        let cg = Cg::replay(r, now, ORIGIN);
        let companies = build_companies(&cg).await;
        assert_eq!(companies.len(), 1);
        let c = &companies[0];
        assert_eq!(c.mnav, Some(1.6));
        assert!(c.mnav_known);
        assert_eq!(c.market_cap, Some(16e9)); // 1.6 x 10e9
        assert_eq!(c.entity_value, Some(16e9));
        // exposure = crypto value / implied company value = 8e9 / 16e9.
        assert!((c.exposure.unwrap() - 0.5).abs() < 1e-12);
        assert!((c.drivers.exposure - 0.5).abs() < 1e-12);
        assert!((c.drivers.mnav - (2.2 - 1.6) / 1.6).abs() < 1e-12);
        // Under water or not, the sigma driver is a graduated value strictly between 0 and 1.
        assert!(c.drivers.sigma > 0.0 && c.drivers.sigma < 1.0);
    }

    #[tokio::test]
    async fn without_a_published_m_nav_the_list_market_cap_is_the_fallback() {
        let now = et_instant(2026, 12, 3, 12, 0);
        let mut r = HashMap::new();
        r.insert(
            "/companies/public_treasury/bitcoin?per_page=20".to_string(),
            ok(json!({"companies": [{"symbol": "X.US", "total_holdings": 100.0, "total_current_value_usd": 8e9, "total_entry_value_usd": 6e9, "market_cap": 16e9}]})),
        );
        r.insert("/entities/list?entity_type=company&per_page=250&page=1".to_string(), ok(json!([{"id": "x", "symbol": "X.US"}])));
        r.insert("/public_treasury/x".to_string(), ok(json!({"m_nav": null, "total_treasury_value_usd": 8e9})));
        let cg = Cg::replay(r, now, ORIGIN);
        let companies = build_companies(&cg).await;
        let c = &companies[0];
        assert_eq!(c.market_cap, Some(16e9));
        assert_eq!(c.mnav, Some(2.0)); // 16e9 / 8e9
        assert!((c.exposure.unwrap() - 0.5).abs() < 1e-12);
    }
}
