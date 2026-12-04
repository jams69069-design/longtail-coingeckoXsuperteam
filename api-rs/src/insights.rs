//! Coin Insights from CoinGecko, kept only when they mention a treasury coin
//! (BTC, ETH, SOL), a desk RWA, or a tokenized asset. Used as bulletin context
//! and recorded in the snapshot `endpoints` list (schema v1 is unchanged).
use std::collections::HashSet;

use futures::FutureExt;
use serde::Serialize;
use serde_json::{json, Value};

use crate::{
    cg::Cg,
    desk::{map_pool, mins},
    news::valid_coin_id,
    sessiondesk::{encode_uri_component, ApiError},
    snapshots::iso,
};

const TREASURY: [&str; 3] = ["bitcoin", "ethereum", "solana"];
const INSIGHT_PATHS: [&str; 4] = [
    "/insights?coin_id=bitcoin&per_page=5",
    "/insights?coin_id=ethereum&per_page=5",
    "/insights?coin_id=solana&per_page=5",
    "/insights?per_page=20",
];

/// Fire the Coin Insights calls so a live capture records them. Failures are ignored.
pub async fn fetch(cg: &Cg) {
    let _ = map_pool(INSIGHT_PATHS.len(), 4, |i| async move { cg.get(INSIGHT_PATHS[i], mins(15)).await }.boxed()).await;
}

pub fn treasury_ids() -> Vec<String> {
    TREASURY.iter().map(|s| (*s).to_string()).collect()
}

/// Desk asset ids plus the three treasury coins (BTC/ETH/SOL map onto their CoinGecko ids).
pub fn watch_ids(desk: &Value) -> Vec<String> {
    let mut ids = treasury_ids();
    if let Some(assets) = desk.get("assets").and_then(Value::as_array) {
        for a in assets {
            if let Some(id) = a.get("id").and_then(Value::as_str) {
                ids.push(id.to_string());
            }
        }
    }
    ids
}

pub fn is_relevant(related: &[String], watch: &[String]) -> bool {
    related.iter().any(|id| watch.iter().any(|w| w == id) || id.contains("tokenized") || id.contains("-rwa-") || id.ends_with("-rwa"))
}

fn slim(item: &Value) -> Option<Value> {
    let title = item.get("title").and_then(Value::as_str).filter(|s| !s.is_empty())?;
    let posted = item.get("posted_at").and_then(Value::as_str).filter(|s| !s.is_empty())?;
    let related: Vec<String> = item
        .get("related_coin_ids")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    Some(json!({
        "title": title,
        "description": item.get("description").and_then(Value::as_str).unwrap_or(""),
        "relatedCoinIds": related,
        "postedAt": posted,
    }))
}

fn items_from_body(body: &Value) -> Vec<Value> {
    match body {
        Value::Array(a) => a.clone(),
        Value::Object(o) => o.get("insights").or_else(|| o.get("data")).and_then(Value::as_array).cloned().unwrap_or_default(),
        _ => vec![],
    }
}

/// Relevant, de-duplicated insights from recorded `/insights` endpoint bodies, newest first, at most five.
pub fn from_endpoints(endpoints: &[Value], watch: &[String]) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for endpoint in endpoints {
        let path = endpoint.get("path").and_then(Value::as_str).unwrap_or("");
        if !path.starts_with("/insights") {
            continue;
        }
        if endpoint.get("ok") == Some(&Value::Bool(false)) {
            continue;
        }
        for item in items_from_body(endpoint.get("body").unwrap_or(&Value::Null)) {
            let Some(slimmed) = slim(&item) else { continue };
            let related: Vec<String> = slimmed["relatedCoinIds"].as_array().unwrap().iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
            if !is_relevant(&related, watch) {
                continue;
            }
            let key = format!("{}|{}", slimmed["title"].as_str().unwrap_or(""), slimmed["postedAt"].as_str().unwrap_or(""));
            if seen.insert(key) {
                out.push(slimmed);
            }
        }
    }
    out.sort_by(|a, b| b["postedAt"].as_str().unwrap_or("").cmp(a["postedAt"].as_str().unwrap_or("")));
    diversify(out, 5)
}

/// Newest first, but at most two items that mention only the same single coin, so a burst of
/// bitcoin headlines does not hide a Solana or tokenized-RWA insight from the same window.
fn diversify(items: Vec<Value>, cap: usize) -> Vec<Value> {
    let sole = |item: &Value| {
        let related: Vec<&str> = item
            .get("relatedCoinIds")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        (related.len() == 1).then_some(related[0].to_string())
    };
    let mut out = Vec::new();
    let mut rest = Vec::new();
    let mut count = std::collections::HashMap::<String, usize>::new();
    for item in items {
        if let Some(id) = sole(&item) {
            if *count.get(&id).unwrap_or(&0) >= 2 {
                rest.push(item);
                continue;
            }
            *count.entry(id).or_default() += 1;
        }
        out.push(item);
        if out.len() == cap {
            return out;
        }
    }
    for item in rest {
        out.push(item);
        if out.len() == cap {
            break;
        }
    }
    out
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InsightItem {
    pub title: String,
    pub description: String,
    pub related_coin_ids: Vec<String>,
    pub posted_at: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InsightsResponse {
    pub source: &'static str,
    pub coin: Option<String>,
    pub fetched_at: String,
    pub insights: Vec<InsightItem>,
}

fn parse_insight(item: &Value) -> Option<InsightItem> {
    let title = item.get("title").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();
    let posted_at = item.get("posted_at").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();
    let related_coin_ids: Vec<String> = item
        .get("related_coin_ids")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    Some(InsightItem {
        title,
        description: item.get("description").and_then(Value::as_str).unwrap_or("").to_string(),
        related_coin_ids,
        posted_at,
    })
}

/// Live Coin Insights for `GET /insights?coin=`, cached 15 minutes via `Cg`.
pub async fn load_insights(cg: &Cg, coin_id: Option<&str>) -> Result<InsightsResponse, ApiError> {
    let coin = match coin_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => {
            if !valid_coin_id(id) {
                return Err(ApiError { status: 400, message: "That coin id is not valid.".into() });
            }
            Some(id.to_string())
        }
        None => None,
    };

    let mut raw_items = Vec::new();
    if let Some(ref id) = coin {
        let path = format!("/insights?coin_id={}&per_page=10", encode_uri_component(id));
        match cg.get(&path, mins(15)).await {
            Ok(body) => raw_items.extend(items_from_body(&body)),
            Err(e) if e.missing_key => return Err(ApiError::from(e)),
            Err(_) => {}
        }
        if raw_items.is_empty()
            && let Ok(feed) = cg.get("/insights?per_page=20", mins(15)).await
        {
            for item in items_from_body(&feed) {
                if let Some(parsed) = parse_insight(&item)
                    && parsed.related_coin_ids.iter().any(|r| r == id)
                {
                    raw_items.push(item);
                }
            }
        }
    } else {
        match cg.get("/insights?per_page=20", mins(15)).await {
            Ok(body) => raw_items.extend(items_from_body(&body)),
            Err(e) if e.missing_key => return Err(ApiError::from(e)),
            Err(e) => return Err(ApiError::from(e)),
        }
    }

    let mut seen = HashSet::new();
    let mut insights = Vec::new();
    for item in raw_items {
        let Some(parsed) = parse_insight(&item) else { continue };
        let key = format!("{}|{}", parsed.title, parsed.posted_at);
        if seen.insert(key) {
            insights.push(parsed);
        }
    }
    insights.sort_by(|a, b| b.posted_at.cmp(&a.posted_at));
    insights.truncate(10);

    Ok(InsightsResponse {
        source: "coingecko",
        coin,
        fetched_at: iso(cg.now_ts()),
        insights,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(title: &str, posted: &str, coins: &[&str]) -> Value {
        json!({"title": title, "description": format!("{title} desc"), "related_coin_ids": coins, "posted_at": posted})
    }

    fn ep(path: &str, items: Vec<Value>) -> Value {
        json!({"path": path, "ok": true, "body": items})
    }

    #[test]
    fn keeps_treasury_tokenized_and_desk_assets_and_drops_the_rest() {
        let endpoints = [ep(
            "/insights?per_page=20",
            vec![
                item("BTC move", "2026-12-02T03:00:00Z", &["bitcoin"]),
                item("HYPE listing", "2026-12-02T04:00:00Z", &["hyperliquid"]),
                item("Tokenized ETF", "2026-12-02T02:00:00Z", &["ishares-0-3-month-treasury-bond-etf-ondo-tokenized-etf"]),
                item("Gold print", "2026-12-02T01:00:00Z", &["gold"]),
            ],
        )];
        let picked = from_endpoints(&endpoints, &["bitcoin".into(), "ethereum".into(), "solana".into(), "gold".into()]);
        let titles: Vec<&str> = picked.iter().map(|v| v["title"].as_str().unwrap()).collect();
        assert_eq!(titles, ["BTC move", "Tokenized ETF", "Gold print"]);
        assert_eq!(picked[0]["relatedCoinIds"][0], "bitcoin");
    }

    #[test]
    fn dedupes_the_same_insight_recorded_on_two_paths_and_orders_by_date() {
        let btc = item("BTC move", "2026-12-02T03:00:00Z", &["bitcoin"]);
        let sol = item("SOL wallets", "2026-12-02T04:00:00Z", &["solana"]);
        let endpoints = [
            ep("/insights?coin_id=bitcoin&per_page=5", vec![btc.clone()]),
            ep("/insights?per_page=20", vec![sol, btc]),
        ];
        let picked = from_endpoints(&endpoints, &treasury_ids());
        assert_eq!(picked.len(), 2);
        assert_eq!(picked[0]["title"], "SOL wallets");
        assert_eq!(picked[1]["title"], "BTC move");
    }

    #[test]
    fn a_burst_of_one_coin_does_not_hide_other_relevant_insights() {
        let items = vec![
            item("BTC 1", "2026-12-02T04:00:00Z", &["bitcoin"]),
            item("BTC 2", "2026-12-02T03:59:00Z", &["bitcoin"]),
            item("BTC 3", "2026-12-02T03:58:00Z", &["bitcoin"]),
            item("BTC 4", "2026-12-02T03:57:00Z", &["bitcoin"]),
            item("SOL wallets", "2026-12-02T03:56:00Z", &["solana"]),
            item("Tokenized ETF", "2026-12-02T03:55:00Z", &["foo-tokenized-etf"]),
        ];
        let picked = from_endpoints(&[ep("/insights?per_page=20", items)], &treasury_ids());
        let titles: Vec<&str> = picked.iter().map(|v| v["title"].as_str().unwrap()).collect();
        assert_eq!(titles, ["BTC 1", "BTC 2", "SOL wallets", "Tokenized ETF", "BTC 3"]);
    }

    #[test]
    fn failed_or_missing_bodies_are_skipped() {
        let endpoints = [
            json!({"path": "/insights?per_page=20", "ok": false, "body": [item("X", "2026-12-02T01:00:00Z", &["bitcoin"])]}),
            json!({"path": "/rwas/markets", "ok": true, "body": [item("not an insight", "2026-12-02T01:00:00Z", &["bitcoin"])]}),
        ];
        assert!(from_endpoints(&endpoints, &treasury_ids()).is_empty());
    }

    #[tokio::test]
    async fn load_insights_returns_coin_insights_and_validates_coin_id() {
        use std::{collections::HashMap, sync::Arc};
        let mut r = HashMap::new();
        r.insert(
            "/insights?coin_id=solana&per_page=10".into(),
            Ok(Arc::new(json!([
                item("SOL older", "2026-12-01T00:00:00Z", &["solana"]),
                item("SOL newest", "2026-12-03T12:00:00Z", &["solana"]),
                item("SOL newest", "2026-12-03T12:00:00Z", &["solana"]),
            ]))),
        );
        let cg = Cg::replay(r, 1_796_000_000_000, "https://pro-api.coingecko.com/api/v3");
        let res = load_insights(&cg, Some("solana")).await.expect("insights load");
        assert_eq!(res.coin.as_deref(), Some("solana"));
        assert_eq!(res.insights.len(), 2);
        assert_eq!(res.insights[0].title, "SOL newest");
        assert_eq!(res.insights[1].title, "SOL older");

        let bad = load_insights(&cg, Some("../bad")).await;
        assert_eq!(bad.unwrap_err().status, 400);
    }
}
