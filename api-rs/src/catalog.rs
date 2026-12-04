//! `GET /catalog`: stocks, ETFs and commodities from `/rwas/markets`, top Solana-ecosystem and
//! global major coins without stablecoins, plus sanitized `?q=` CoinGecko search. Cached 60 s.
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;

use crate::{
    cg::Cg,
    news::valid_coin_id,
    sessiondesk::{ApiError, encode_uri_component, https},
};

const STABLES: &[&str] = &[
    "usdt", "usdc", "usds", "usde", "usdg", "usdy", "usd1", "pyusd", "usyc", "fdusd", "dai", "usdp", "tusd", "eurc", "usdt0", "rlusd", "usdd", "frax",
    "crvusd", "gho", "usd0", "susds", "susde", "usdtb", "busd", "lusd",
];
const SEARCH_TTL: Duration = Duration::from_secs(5 * 60);
const SEARCH_CACHE_CAP: usize = 64;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct StockChoice {
    pub id: String,
    pub ticker: String,
    pub name: String,
    pub kind: &'static str,
    pub image: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CoinChoice {
    pub id: String,
    pub ticker: String,
    pub name: String,
    pub image: Option<String>,
    pub price: Option<f64>,
    pub change: Option<f64>,
    pub category: &'static str,
    pub market_cap: Option<f64>,
    pub volume_24h: Option<f64>,
    pub change_24h: Option<f64>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Catalog {
    pub stocks: Vec<StockChoice>,
    pub cryptos: Vec<CoinChoice>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct CatalogSearch {
    pub query: String,
    pub stocks: Vec<StockChoice>,
    pub cryptos: Vec<CoinChoice>,
}

static CACHE: Mutex<Option<(Instant, Catalog)>> = Mutex::new(None);
static SEARCH_CACHE: Mutex<Vec<(String, Instant, CatalogSearch)>> = Mutex::new(Vec::new());

fn kind_of(asset_type: Option<&str>) -> Option<&'static str> {
    match asset_type {
        Some("stock") => Some("Stock"),
        Some("etf") => Some("ETF"),
        Some("commodity") => Some("Commodity"),
        _ => None,
    }
}

pub fn is_stablecoin(symbol: &str) -> bool {
    STABLES.contains(&symbol.trim().to_lowercase().as_str())
}

fn finite_num(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.is_finite())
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

pub fn cryptos_from_category(coins: &[Value], category: &'static str, limit: usize) -> Vec<CoinChoice> {
    coins
        .iter()
        .filter(|c| !is_stablecoin(c.get("symbol").and_then(Value::as_str).unwrap_or("")))
        .take(limit)
        .filter_map(|coin| {
            let change = finite_num(coin.get("price_change_percentage_24h"));
            Some(CoinChoice {
                id: coin.get("id").and_then(Value::as_str)?.to_string(),
                ticker: coin.get("symbol").and_then(Value::as_str)?.to_uppercase(),
                name: coin.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                image: https(coin.get("image").and_then(Value::as_str)),
                price: finite_num(coin.get("current_price")),
                change,
                category,
                market_cap: finite_num(coin.get("market_cap")),
                volume_24h: finite_num(coin.get("total_volume")),
                change_24h: change,
            })
        })
        .collect()
}

pub fn cryptos_from(coins: &[Value]) -> Vec<CoinChoice> {
    cryptos_from_category(coins, "solana", 30)
}

pub fn merge_cryptos(solana: Vec<CoinChoice>, majors: Vec<CoinChoice>) -> Vec<CoinChoice> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(solana.len() + majors.len());
    for coin in solana.into_iter().chain(majors) {
        if seen.insert(coin.id.clone()) {
            out.push(coin);
        }
    }
    out
}

pub fn sanitize_search_query(raw: &str) -> Result<String, ApiError> {
    let bad = |msg: &str| ApiError { status: 400, message: msg.into() };
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(bad("Search query must be 1 to 64 characters."));
    }
    if trimmed.contains("..") || trimmed.starts_with('.') {
        return Err(bad("Invalid search query."));
    }
    if !trimmed.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'-' | b'_' | b'.')) {
        return Err(bad("Search query contains invalid characters."));
    }
    if !trimmed.bytes().any(|b| b.is_ascii_alphanumeric()) {
        return Err(bad("Search query must include an alphanumeric character."));
    }
    let normalized = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok(normalized)
}

/// Last catalog served, even if the 60 s cache has expired. The community route uses this as a fallback allowlist.
pub fn last() -> Option<Catalog> {
    CACHE.lock().unwrap().as_ref().map(|(_, c)| c.clone())
}

pub async fn load_catalog(cg: &Cg) -> Result<Catalog, ApiError> {
    if !cg.is_replay()
        && let Some((at, body)) = CACHE.lock().unwrap().as_ref()
        && at.elapsed() < Duration::from_secs(60)
    {
        return Ok(body.clone());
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
    let (solana_res, majors_res) = tokio::join!(
        cg.get("/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=80&sparkline=false", Duration::from_secs(60)),
        cg.get("/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=60&sparkline=false", Duration::from_secs(60)),
    );
    let solana_rows = match &solana_res {
        Ok(v) => v.as_array().map_or(&[][..], Vec::as_slice),
        Err(e) if e.missing_key => return Err(ApiError::from(e.clone())),
        Err(_) => &[],
    };
    let majors_rows = match &majors_res {
        Ok(v) => v.as_array().map_or(&[][..], Vec::as_slice),
        Err(e) if e.missing_key => return Err(ApiError::from(e.clone())),
        Err(_) => &[],
    };
    if let (Err(e), Err(_)) = (solana_res.as_ref(), majors_res.as_ref()) {
        return Err(ApiError::from(e.clone()));
    }

    let solana = cryptos_from_category(solana_rows, "solana", 30);
    let majors = cryptos_from_category(majors_rows, "major", 25);
    let body = Catalog { stocks: stocks_from(&batches), cryptos: merge_cryptos(solana, majors) };
    if !cg.is_replay() {
        *CACHE.lock().unwrap() = Some((Instant::now(), body.clone()));
    }
    Ok(body)
}

pub async fn search_catalog(cg: &Cg, raw_query: &str) -> Result<CatalogSearch, ApiError> {
    let query = sanitize_search_query(raw_query)?;
    let key = query.to_lowercase();
    if !cg.is_replay() {
        let mut cache = SEARCH_CACHE.lock().unwrap();
        cache.retain(|(_, at, _)| at.elapsed() < SEARCH_TTL);
        if let Some((_, _, hit)) = cache.iter().find(|(k, ..)| *k == key) {
            return Ok(hit.clone());
        }
    }

    let search_path = format!("/search?query={}", encode_uri_component(&query));
    let search_body = cg.get(&search_path, SEARCH_TTL).await?;
    let mut hits: Vec<CoinChoice> = search_body
        .get("coins")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|coin| {
            let id = coin.get("id").and_then(Value::as_str)?;
            let symbol = coin.get("symbol").and_then(Value::as_str)?;
            if !valid_coin_id(id) || is_stablecoin(symbol) {
                return None;
            }
            Some(CoinChoice {
                id: id.to_string(),
                ticker: symbol.to_uppercase(),
                name: coin.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                image: https(coin.get("large").and_then(Value::as_str)).or_else(|| https(coin.get("thumb").and_then(Value::as_str))),
                price: None,
                change: None,
                category: "search",
                market_cap: None,
                volume_24h: None,
                change_24h: None,
            })
        })
        .take(25)
        .collect();

    if !hits.is_empty() {
        let ids: Vec<&str> = hits.iter().map(|c| c.id.as_str()).collect();
        let markets_path = format!("/coins/markets?vs_currency=usd&ids={}&per_page=25&sparkline=false", encode_uri_component(&ids.join(",")));
        if let Ok(markets_body) = cg.get(&markets_path, Duration::from_secs(60)).await {
            let mut by_id: HashMap<&str, &Value> = HashMap::new();
            for row in markets_body.as_array().into_iter().flatten() {
                if let Some(id) = row.get("id").and_then(Value::as_str) {
                    by_id.insert(id, row);
                }
            }
            for item in &mut hits {
                if let Some(row) = by_id.get(item.id.as_str()) {
                    let change = finite_num(row.get("price_change_percentage_24h"));
                    item.price = finite_num(row.get("current_price"));
                    item.change = change;
                    item.change_24h = change;
                    item.market_cap = finite_num(row.get("market_cap"));
                    item.volume_24h = finite_num(row.get("total_volume"));
                    if item.image.is_none() {
                        item.image = https(row.get("image").and_then(Value::as_str));
                    }
                }
            }
        }
    }

    let stocks = last()
        .map(|c| c.stocks)
        .unwrap_or_default()
        .into_iter()
        .filter(|s| s.id.to_lowercase().contains(&key) || s.ticker.to_lowercase().contains(&key) || s.name.to_lowercase().contains(&key))
        .collect();

    let result = CatalogSearch { query, stocks, cryptos: hits };
    if !cg.is_replay() {
        let mut cache = SEARCH_CACHE.lock().unwrap();
        cache.retain(|(k, at, _)| k != &key && at.elapsed() < SEARCH_TTL);
        if cache.len() >= SEARCH_CACHE_CAP {
            cache.remove(0);
        }
        cache.push((key, Instant::now(), result.clone()));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cg::CgError;
    use serde_json::json;
    use std::sync::Arc;

    const ORIGIN: &str = "https://pro-api.coingecko.com/api/v3";

    fn ok(v: Value) -> Result<Arc<Value>, CgError> {
        Ok(Arc::new(v))
    }

    #[test]
    fn filters_stablecoins_and_deduplicates_between_solana_and_majors() {
        let sol_rows = vec![
            json!({"id": "usd-coin", "symbol": "usdc", "name": "USDC", "current_price": 1.0}),
            json!({"id": "solana", "symbol": "sol", "name": "Solana", "current_price": 150.0, "market_cap": 70e9, "total_volume": 4e9, "price_change_percentage_24h": 3.5}),
            json!({"id": "jupiter-exchange-solana", "symbol": "jup", "name": "Jupiter", "current_price": 1.1}),
        ];
        let major_rows = vec![
            json!({"id": "tether", "symbol": "usdt", "name": "Tether", "current_price": 1.0}),
            json!({"id": "bitcoin", "symbol": "btc", "name": "Bitcoin", "current_price": 95000.0, "market_cap": 1.8e12, "total_volume": 35e9, "price_change_percentage_24h": 1.2}),
            json!({"id": "solana", "symbol": "sol", "name": "Solana", "current_price": 150.0}),
            json!({"id": "ethereum", "symbol": "eth", "name": "Ethereum", "current_price": 3400.0}),
        ];
        let sol = cryptos_from_category(&sol_rows, "solana", 30);
        let maj = cryptos_from_category(&major_rows, "major", 25);
        let merged = merge_cryptos(sol, maj);
        let ids: Vec<&str> = merged.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["solana", "jupiter-exchange-solana", "bitcoin", "ethereum"]);
        assert_eq!(merged[0].category, "solana");
        assert_eq!(merged[2].category, "major");
        assert_eq!(merged[2].market_cap, Some(1.8e12));
        assert_eq!(merged[2].volume_24h, Some(35e9));
        assert_eq!(merged[2].change_24h, Some(1.2));
    }

    #[test]
    fn sanitize_search_query_rejects_traversal_and_invalid_chars() {
        assert_eq!(sanitize_search_query("  bitcoin  cash ").unwrap(), "bitcoin cash");
        assert_eq!(sanitize_search_query("sol_1-2").unwrap(), "sol_1-2");
        assert!(sanitize_search_query("").is_err());
        assert!(sanitize_search_query("   ").is_err());
        assert!(sanitize_search_query("../etc/passwd").is_err());
        assert!(sanitize_search_query("foo..bar").is_err());
        assert!(sanitize_search_query("btc/eth").is_err());
        assert!(sanitize_search_query("btc&key=1").is_err());
        assert!(sanitize_search_query("btc?x=1").is_err());
        assert!(sanitize_search_query("...").is_err());
        assert!(sanitize_search_query(&"a".repeat(65)).is_err());
    }

    #[tokio::test]
    async fn load_catalog_merges_solana_and_global_majors_without_duplicates() {
        let mut r = HashMap::new();
        r.insert(
            "/rwas/markets?order=volume_desc&per_page=50&page=1&sparkline=false".into(),
            ok(json!([{"id": "nvidia", "symbol": "nvda", "name": "Nvidia", "asset_type": "stock"}])),
        );
        r.insert(
            "/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=80&sparkline=false".into(),
            ok(json!([
                {"id": "usd-coin", "symbol": "usdc", "name": "USDC", "current_price": 1.0},
                {"id": "solana", "symbol": "sol", "name": "Solana", "current_price": 160.0, "market_cap": 75e9, "total_volume": 5e9, "price_change_percentage_24h": 4.2},
                {"id": "bonk", "symbol": "bonk", "name": "Bonk", "current_price": 0.00003},
            ])),
        );
        r.insert(
            "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=60&sparkline=false".into(),
            ok(json!([
                {"id": "tether", "symbol": "usdt", "name": "Tether", "current_price": 1.0},
                {"id": "bitcoin", "symbol": "btc", "name": "Bitcoin", "current_price": 96000.0, "market_cap": 1.9e12, "total_volume": 40e9, "price_change_percentage_24h": 2.1},
                {"id": "solana", "symbol": "sol", "name": "Solana", "current_price": 160.0},
            ])),
        );
        let cg = Cg::replay(r, 1_796_000_000_000, ORIGIN);
        let cat = load_catalog(&cg).await.expect("catalog loads");
        assert_eq!(cat.stocks.len(), 1);
        let ids: Vec<&str> = cat.cryptos.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["solana", "bonk", "bitcoin"]);
        assert_eq!(cat.cryptos[0].category, "solana");
        assert_eq!(cat.cryptos[2].category, "major");
    }

    #[tokio::test]
    async fn search_catalog_queries_coingecko_and_enriches_market_data() {
        let mut r = HashMap::new();
        r.insert(
            "/search?query=chainlink".into(),
            ok(json!({"coins": [
                {"id": "chainlink", "symbol": "link", "name": "Chainlink", "large": "https://coin-images.coingecko.com/link.png"},
                {"id": "usd-coin", "symbol": "usdc", "name": "USDC", "large": "https://coin-images.coingecko.com/usdc.png"}
            ]})),
        );
        r.insert(
            "/coins/markets?vs_currency=usd&ids=chainlink&per_page=25&sparkline=false".into(),
            ok(json!([{"id": "chainlink", "current_price": 24.5, "market_cap": 15e9, "total_volume": 800e6, "price_change_percentage_24h": 5.5}])),
        );
        let cg = Cg::replay(r, 1_796_000_000_000, ORIGIN);
        let res = search_catalog(&cg, " chainlink ").await.expect("search succeeds");
        assert_eq!(res.query, "chainlink");
        assert_eq!(res.cryptos.len(), 1);
        assert_eq!(res.cryptos[0].id, "chainlink");
        assert_eq!(res.cryptos[0].category, "search");
        assert_eq!(res.cryptos[0].price, Some(24.5));
        assert_eq!(res.cryptos[0].market_cap, Some(15e9));
    }
}
