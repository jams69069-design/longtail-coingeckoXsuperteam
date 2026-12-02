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
    session::{in_regular_session, last_session_close, last_week_open, nearest, Side},
    snapshots::iso,
};

const ASSET_LIMIT: usize = 8;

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
pub(crate) async fn map_pool<'a, R, F>(len: usize, limit: usize, run: F) -> Vec<R>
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
    if !(price > 0.0) || !(reference > 0.0) {
        return false;
    }
    let ratio = price / reference;
    ratio > 0.4 && ratio < 2.5
}

fn pairs(v: Option<&Value>) -> Vec<(f64, f64)> {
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
    if sorted.len() % 2 == 0 { (sorted[mid - 1] + sorted[mid]) / 2.0 } else { sorted[mid] }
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
    let week_open = last_week_open(now).map(|t| t as f64);
    let weekend_implied = week_open.and_then(|t| nearest(&prices, t, Side::Before));
    let monday_open = week_open.and_then(|t| nearest(&prices, t, Side::After));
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
    let solana = tokens.iter().find_map(|t| t.pointer("/platforms/solana").and_then(Value::as_str).filter(|s| !s.is_empty()));
    let (mut trades_off, mut trades_session, mut trades_known) = (0u64, 0u64, false);
    if let Some(address) = solana {
        let trades = cg.get(&format!("/onchain/networks/solana/tokens/{address}/trades"), mins(5)).await.ok();
        let times: Vec<i64> = trades
            .as_deref()
            .and_then(|t| t.get("data"))
            .and_then(Value::as_array)
            .map(|rows| rows.iter().filter_map(trade_time).collect())
            .unwrap_or_default();
        if !times.is_empty() {
            trades_known = true;
            trades_session = times.iter().filter(|t| in_regular_session(**t)).count() as u64;
            trades_off = times.len() as u64 - trades_session;
        }
    }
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
    let enough = monday_check.is_some() && (!trades_known || trades_off >= 20);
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
    let path = format!("/public_treasury/{entity}/transaction_history?coin_ids={coin_id}&per_page=250&order=date_desc");
    let body = cg.get(&path, mins(10)).await.ok()?;
    Some(body.get("transactions")?.as_array()?.clone())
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

async fn build_companies(cg: &Cg) -> Vec<Company> {
    let vols = map_pool(COINS.len(), 3, |i| async move { coin_vol(cg, COINS[i].0).await }.boxed()).await;
    let lists = candidates(cg).await;
    let listed = &lists;
    let histories = map_pool(lists.len(), 3, |i| async move {
        let (company, _, coin_id) = &listed[i];
        transactions(cg, company, coin_id).await
    }
    .boxed())
    .await;
    let mut out = Vec::new();
    for ((company, coin, coin_id), history) in lists.into_iter().zip(histories) {
        let num = |k: &str| company.get(k).and_then(Value::as_f64).unwrap_or(0.0);
        let (holdings, current, entry_value) = (num("total_holdings"), num("total_current_value_usd"), num("total_entry_value_usd"));
        if holdings <= 0.0 || current <= 0.0 || entry_value <= 0.0 {
            continue;
        }
        let price = current / holdings;
        let entry = entry_value / holdings;
        let market_cap = company.get("market_cap").and_then(Value::as_f64).filter(|m| *m > 0.0);
        let vol = COINS.iter().position(|(id, _)| *id == coin_id).and_then(|i| vols[i]);
        let flow = history.as_deref().and_then(|txs| flow_30d(txs, cg.now_ms(), holdings));
        let scored = treasury_score(&ScoreInput { entry, price, vol30: vol, crypto_value: current, entity_value: market_cap, flow: flow.map(|f| f.1) });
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
            mnav_known: market_cap.is_some(),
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

pub async fn build_desk(cg: &Cg) -> Result<Desk, CgError> {
    let markets = cg
        .get(&format!("/rwas/markets?order=volume_desc&per_page={ASSET_LIMIT}&page=1&sparkline=false"), Duration::from_secs(60))
        .await?;
    let rows: Vec<&Value> = markets
        .as_array()
        .ok_or_else(|| CgError::new(None, "CoinGecko devolvió un formato inesperado en /rwas/markets."))?
        .iter()
        .take(ASSET_LIMIT)
        .collect();
    let built = map_pool(rows.len(), 4, |i| build_asset(cg, rows[i]).boxed()).await;
    let assets: Vec<Asset> = built.into_iter().flatten().collect();
    let companies = build_companies(cg).await;
    // Recorded as snapshot endpoints; not part of the desk (schema and parity stay on v1).
    crate::insights::fetch(cg).await;
    Ok(Desk { source: "coingecko", fetched_at: iso(cg.now_ts()), assets, companies })
}

/// Solana mints of the tokenized assets in the desk, so a wallet view can join balances to gaps.
/// Reuses the cached market and detail responses; adds no new CoinGecko endpoints.
pub async fn build_mints(cg: &Cg) -> Result<Vec<serde_json::Value>, CgError> {
    let markets = cg
        .get(&format!("/rwas/markets?order=volume_desc&per_page={ASSET_LIMIT}&page=1&sparkline=false"), Duration::from_secs(60))
        .await?;
    let ids: Vec<String> = markets
        .as_array()
        .ok_or_else(|| CgError::new(None, "CoinGecko devolvió un formato inesperado en /rwas/markets."))?
        .iter()
        .take(ASSET_LIMIT)
        .filter_map(|m| m.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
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
