//! `GET /catalog`: stocks, ETFs and commodities from `/rwas/markets`, and the top Solana-ecosystem
//! coins without stablecoins. Ported from the former Node API (`api/src/catalog.ts`). Cached 60 s.
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;

use crate::{
    cg::Cg,
    sessiondesk::{ApiError, https},
};

const STABLES: &[&str] = &["usdt", "usdc", "usds", "usde", "usdg", "usdy", "usd1", "pyusd", "usyc", "fdusd", "dai", "usdp", "tusd", "eurc", "usdt0"];

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct StockChoice {
    pub id: String,
    pub ticker: String,
    pub name: String,
    pub kind: &'static str,
    pub image: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct CoinChoice {
    pub id: String,
    pub ticker: String,
    pub name: String,
    pub image: Option<String>,
    pub price: Option<f64>,
    pub change: Option<f64>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Catalog {
    pub stocks: Vec<StockChoice>,
    pub cryptos: Vec<CoinChoice>,
}

static CACHE: Mutex<Option<(Instant, Catalog)>> = Mutex::new(None);

fn kind_of(asset_type: Option<&str>) -> Option<&'static str> {
    match asset_type {
        Some("stock") => Some("Stock"),
        Some("etf") => Some("ETF"),
        Some("commodity") => Some("Commodity"),
        _ => None,
    }
}

pub fn stocks_from(batches: &[Vec<Value>]) -> Vec<StockChoice> {
    let mut stocks = Vec::new();
    for batch in batches {
        for market in batch {
            let Some(kind) = kind_of(market.get("asset_type").and_then(Value::as_str)) else { continue };
            let (Some(id), Some(symbol)) = (market.get("id").and_then(Value::as_str), market.get("symbol").and_then(Value::as_str)) else { continue };
            stocks.push(StockChoice {
                id: id.to_string(),
                ticker: symbol.to_uppercase(),
                name: market.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                kind,
                image: https(market.get("image").and_then(Value::as_str)),
            });
        }
    }
    stocks
}

pub fn cryptos_from(coins: &[Value]) -> Vec<CoinChoice> {
    coins
        .iter()
        .filter(|c| !STABLES.contains(&c.get("symbol").and_then(Value::as_str).unwrap_or("").to_lowercase().as_str()))
        .take(30)
        .filter_map(|coin| {
            Some(CoinChoice {
                id: coin.get("id").and_then(Value::as_str)?.to_string(),
                ticker: coin.get("symbol").and_then(Value::as_str)?.to_uppercase(),
                name: coin.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                image: https(coin.get("image").and_then(Value::as_str)),
                price: coin.get("current_price").and_then(Value::as_f64),
                change: coin.get("price_change_percentage_24h").and_then(Value::as_f64),
            })
        })
        .collect()
}


/// Last catalog served, even if the 60 s cache has expired. The community route uses this as a fallback allowlist.
pub fn last() -> Option<Catalog> {
    CACHE.lock().unwrap().as_ref().map(|(_, c)| c.clone())
}

pub async fn load_catalog(cg: &Cg) -> Result<Catalog, ApiError> {
    if let Some((at, body)) = CACHE.lock().unwrap().as_ref() {
        if at.elapsed() < Duration::from_secs(60) {
            return Ok(body.clone());
        }
    }
    let mut batches = Vec::new();
    for page in [1, 2] {
        let batch = cg.get(&format!("/rwas/markets?order=volume_desc&per_page=50&page={page}&sparkline=false"), Duration::from_secs(60)).await?;
        let rows = batch.as_array().cloned().unwrap_or_default();
        let len = rows.len();
        batches.push(rows);
        if len < 50 {
            break;
        }
    }
    let coins = cg
        .get("/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=80&sparkline=false", Duration::from_secs(60))
        .await?;
    let body = Catalog { stocks: stocks_from(&batches), cryptos: cryptos_from(coins.as_array().map_or(&[], Vec::as_slice)) };
    *CACHE.lock().unwrap() = Some((Instant::now(), body.clone()));
    Ok(body)
}
