//! `GET /community?symbol=&kind=`: Stocktwits bullish/bearish tags for a symbol, read as a FOMO/FUD mood.
//! Ported from the former Node API (`api/src/community.ts`). The Node version shelled out to
//! `python3` + urllib because Stocktwits answers 403 to other HTTP clients; this uses the same
//! official Python with the same request. The symbol is validated (`[A-Z0-9]{1,12}`) before it is
//! passed as an argument, never through a shell.
//!
//! Only tickers in the catalog (`GET /catalog`: stocks plus cryptos) are fetched. Successes are
//! cached for 5 minutes, failures and empty streams for 60 seconds. At most two Stocktwits
//! requests run at once; if both slots are busy the handler waits 250 ms, then returns a cached
//! or empty body without forking. The cache only holds allowlisted streams, so it cannot grow
//! past the catalog.
use std::{
    collections::HashMap,
    future::Future,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;
use tokio::process::Command;
use tokio::sync::Semaphore;

use crate::{catalog::Catalog, cg::Cg, news::NewsMood};

const PYTHON: &str = r#"import sys,urllib.request
url=sys.argv[1]
req=urllib.request.Request(url,headers={"User-Agent":"247macro","Accept":"application/json"})

try:
    with urllib.request.urlopen(req, timeout=20) as res:
        sys.stdout.buffer.write(res.read())
except Exception:
    sys.exit(1)
"#;

/// A successful Stocktwits read is reused this long.
pub const SUCCESS_TTL: Duration = Duration::from_secs(5 * 60);
/// A failed or empty read is reused this long, so retries do not fork again immediately.
pub const NEGATIVE_TTL: Duration = Duration::from_secs(60);
/// At most this many python3 Stocktwits fetches run at once.
pub const MAX_IN_FLIGHT: usize = 2;
/// How long to wait for a slot before giving up and returning a cached or empty body.
const PERMIT_WAIT: Duration = Duration::from_millis(250);

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Community {
    pub symbol: String,
    pub source: &'static str,
    pub mood: NewsMood,
    pub detail: String,
}

struct Cached {
    at: Instant,
    ttl: Duration,
    body: Community,
}

static CACHE: OnceLock<Mutex<HashMap<String, Cached>>> = OnceLock::new();
static SLOTS: OnceLock<Semaphore> = OnceLock::new();

fn cache() -> std::sync::MutexGuard<'static, HashMap<String, Cached>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap()
}

fn slots() -> &'static Semaphore {
    SLOTS.get_or_init(|| Semaphore::new(MAX_IN_FLIGHT))
}

/// JavaScript `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

pub fn judge_tags(bull: u32, bear: u32, plain: u32) -> (NewsMood, String) {
    let tagged = bull + bear;
    let lean = i64::from(bull) - i64::from(bear);
    let verdict = if tagged < 8 || lean.abs() < 6 {
        "neutral"
    } else if lean > 0 {
        "fomo"
    } else {
        "fud"
    };
    let index = if verdict == "neutral" { 50.0 } else { js_round(50.0 + (lean as f64 / f64::from(tagged)) * 50.0).clamp(0.0, 100.0) };
    let mood = NewsMood { verdict, index, words: Vec::new(), up: bull, down: bear, total: tagged + plain };
    (mood, format!("{bull} bullish · {bear} bearish"))
}

pub fn stream_symbol(symbol: &str, crypto: bool) -> String {
    let clean: String = symbol.to_uppercase().chars().filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).collect();
    if clean.is_empty() || clean.len() > 12 {
        return String::new();
    }
    if crypto { format!("{clean}.X") } else { clean }
}

/// True when this ticker is on the catalog the web already shows (`/api/catalog`).
pub fn listed(catalog: &Catalog, symbol: &str, crypto: bool) -> bool {
    let stream = stream_symbol(symbol, crypto);
    if stream.is_empty() {
        return false;
    }
    if crypto {
        catalog.cryptos.iter().any(|c| stream_symbol(&c.ticker, true) == stream)
    } else {
        catalog.stocks.iter().any(|s| stream_symbol(&s.ticker, false) == stream)
    }
}

fn empty(symbol: &str, stream: &str, detail: &str) -> Community {
    Community {
        symbol: if stream.is_empty() { symbol.to_string() } else { stream.to_string() },
        source: "stocktwits",
        mood: NewsMood { verdict: "neutral", index: 50.0, words: Vec::new(), up: 0, down: 0, total: 0 },
        detail: detail.to_string(),
    }
}

fn evict_expired(cache: &mut HashMap<String, Cached>) {
    cache.retain(|_, entry| entry.at.elapsed() < entry.ttl);
}

fn cache_get(stream: &str) -> Option<Community> {
    let mut cache = cache();
    evict_expired(&mut cache);
    cache.get(stream).map(|e| e.body.clone())
}

fn cache_stale(stream: &str) -> Option<Community> {
    cache().get(stream).map(|e| e.body.clone())
}

fn cache_put(stream: String, body: Community, ttl: Duration, allowlist_len: usize) {
    let mut cache = cache();
    evict_expired(&mut cache);
    let cap = allowlist_len.max(1);
    if cache.len() >= cap
        && !cache.contains_key(&stream)
        && let Some(oldest) = cache.iter().min_by_key(|(_, e)| e.at).map(|(k, _)| k.clone())
    {
        cache.remove(&oldest);
    }
    cache.insert(stream, Cached { at: Instant::now(), ttl, body });
}

async fn read_stream(stream: &str) -> Option<Value> {
    let url = format!("https://api.stocktwits.com/api/2/streams/symbol/{stream}.json");
    let run = Command::new("/usr/bin/python3").arg("-c").arg(PYTHON).arg(&url).kill_on_drop(true).output();
    let output = tokio::time::timeout(Duration::from_secs(25), run).await.ok()?.ok()?;
    if !output.status.success() {
        return None;
    }
    serde_json::from_slice(&output.stdout).ok()
}

pub fn count_tags(body: &Value) -> (u32, u32, u32) {
    let (mut bull, mut bear, mut plain) = (0, 0, 0);
    for message in body.get("messages").and_then(Value::as_array).into_iter().flatten() {
        match message.pointer("/entities/sentiment/basic").and_then(Value::as_str) {
            Some("Bullish") => bull += 1,
            Some("Bearish") => bear += 1,
            _ => plain += 1,
        }
    }
    (bull, bear, plain)
}

/// Live path: resolve the catalog (or the last cached one), then fetch only allowlisted symbols.
pub async fn load_community(cg: &Cg, symbol: &str, crypto: bool) -> Community {
    let catalog = match crate::catalog::load_catalog(cg).await {
        Ok(c) => c,
        Err(_) => match crate::catalog::last() {
            Some(c) => c,
            None => return empty(symbol, "", "The community stream did not respond."),
        },
    };
    load_listed(&catalog, symbol, crypto, fetch_stream).await
}

async fn fetch_stream(stream: String) -> Option<Value> {
    read_stream(&stream).await
}

async fn load_listed<F, Fut>(catalog: &Catalog, symbol: &str, crypto: bool, fetch: F) -> Community
where
    F: FnOnce(String) -> Fut,
    Fut: Future<Output = Option<Value>>,
{
    let stream = stream_symbol(symbol, crypto);
    if stream.is_empty() {
        return empty(symbol, &stream, "No symbol for this name. The needle stays in the middle.");
    }
    if !listed(catalog, symbol, crypto) {
        return empty(symbol, &stream, "No symbol for this name. The needle stays in the middle.");
    }
    if let Some(body) = cache_get(&stream) {
        return body;
    }
    let permit = match tokio::time::timeout(PERMIT_WAIT, slots().acquire()).await {
        Ok(Ok(permit)) => permit,
        _ => {
            return cache_stale(&stream).unwrap_or_else(|| empty(&stream, &stream, "The community stream did not respond."));
        }
    };
    if let Some(body) = cache_get(&stream) {
        return body;
    }
    let fetched = fetch(stream.clone()).await;
    drop(permit);
    let allowlist_len = catalog.stocks.len() + catalog.cryptos.len();
    match fetched {
        None => {
            let body = empty(symbol, &stream, "No Stocktwits stream for this name. The needle stays in the middle.");
            cache_put(stream, body.clone(), NEGATIVE_TTL, allowlist_len);
            body
        }
        Some(payload) => {
            let (bull, bear, plain) = count_tags(&payload);
            let (mood, detail) = judge_tags(bull, bear, plain);
            let saved = Community { symbol: stream.clone(), source: "stocktwits", mood, detail };
            cache_put(stream, saved.clone(), SUCCESS_TTL, allowlist_len);
            saved
        }
    }
}

#[cfg(test)]
mod ported_tests {
    use super::*;

    #[test]
    fn a_small_sample_stays_neutral() {
        let (mood, _) = judge_tags(5, 1, 2);
        assert_eq!(mood.verdict, "neutral");
        assert_eq!(mood.index, 50.0);
    }

    #[test]
    fn a_wide_bullish_gap_is_fomo() {
        let (mood, detail) = judge_tags(16, 5, 9);
        assert_eq!(mood.verdict, "fomo");
        assert!(mood.index > 50.0);
        assert_eq!(detail, "16 bullish · 5 bearish");
    }

    #[test]
    fn a_wide_bearish_gap_is_fud() {
        let (mood, _) = judge_tags(4, 14, 6);
        assert_eq!(mood.verdict, "fud");
        assert!(mood.index < 50.0);
    }

    #[test]
    fn untagged_posts_do_not_close_a_gap_of_five() {
        let (mood, _) = judge_tags(10, 5, 20);
        assert_eq!(mood.verdict, "neutral");
        assert_eq!(mood.index, 50.0);
    }

    #[test]
    fn stream_symbols_are_cleaned_and_crypto_gets_the_x_suffix() {
        assert_eq!(stream_symbol("nvda", false), "NVDA");
        assert_eq!(stream_symbol("btc", true), "BTC.X");
        assert_eq!(stream_symbol("../x?y", false), "XY");
        assert_eq!(stream_symbol("", false), "");
    }
}

#[cfg(test)]
mod hardening_tests {
    use super::*;
    use crate::catalog::{CoinChoice, StockChoice};
    use std::sync::atomic::{AtomicU32, Ordering};
    use tokio::sync::Mutex;

    static TEST_LOCK: Mutex<()> = Mutex::const_new(());

    fn reset() {
        cache().clear();
    }

    fn stock(ticker: &str) -> StockChoice {
        StockChoice { id: ticker.to_lowercase(), ticker: ticker.to_string(), name: ticker.to_string(), kind: "Stock", image: None }
    }

    fn coin(ticker: &str) -> CoinChoice {
        CoinChoice {
            id: ticker.to_lowercase(),
            ticker: ticker.to_string(),
            name: ticker.to_string(),
            image: None,
            price: None,
            change: None,
            category: "solana",
            market_cap: None,
            volume_24h: None,
            change_24h: None,
        }
    }

    fn catalog() -> Catalog {
        Catalog { stocks: vec![stock("NVDA"), stock("AAPL")], cryptos: vec![coin("SOL")] }
    }

    fn hit() -> Value {
        serde_json::json!({"messages": [
            {"entities": {"sentiment": {"basic": "Bullish"}}},
            {"entities": {"sentiment": {"basic": "Bullish"}}},
        ]})
    }

    #[test]
    fn success_ttl_is_at_least_a_few_minutes() {
        assert!(SUCCESS_TTL >= Duration::from_secs(3 * 60));
        assert!(NEGATIVE_TTL <= SUCCESS_TTL);
        assert_eq!(MAX_IN_FLIGHT, 2);
    }

    #[tokio::test]
    async fn an_unlisted_symbol_never_spawns() {
        let _g = TEST_LOCK.lock().await;
        reset();
        let forks = AtomicU32::new(0);
        let body = load_listed(&catalog(), "MSFT", false, |_stream| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 0);
        assert_eq!(body.detail, "No symbol for this name. The needle stays in the middle.");
        assert_eq!(body.mood.total, 0);
        assert!(cache().is_empty(), "unlisted symbols must not enter the cache");
    }

    #[tokio::test]
    async fn a_crypto_not_on_the_catalog_never_spawns() {
        let _g = TEST_LOCK.lock().await;
        reset();
        let forks = AtomicU32::new(0);
        let _ = load_listed(&catalog(), "SOL", false, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 0);
        let forks = AtomicU32::new(0);
        let _ = load_listed(&catalog(), "NVDA", true, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_failed_fetch_is_cached_and_does_not_fork_again() {
        let _g = TEST_LOCK.lock().await;
        reset();
        let forks = AtomicU32::new(0);
        let first = load_listed(&catalog(), "NVDA", false, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 1);
        assert_eq!(first.detail, "No Stocktwits stream for this name. The needle stays in the middle.");
        let second = load_listed(&catalog(), "NVDA", false, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 1);
        assert_eq!(second, first);
    }

    #[tokio::test]
    async fn a_successful_fetch_is_cached() {
        let _g = TEST_LOCK.lock().await;
        reset();
        let forks = AtomicU32::new(0);
        let first = load_listed(&catalog(), "SOL", true, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { Some(hit()) }
        })
        .await;
        assert_eq!(first.symbol, "SOL.X");
        assert_eq!(first.mood.up, 2);
        let second = load_listed(&catalog(), "sol", true, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        assert_eq!(forks.load(Ordering::SeqCst), 1);
        assert_eq!(second, first);
    }

    #[tokio::test]
    async fn the_cap_returns_empty_without_forking_when_both_slots_are_busy() {
        let _g = TEST_LOCK.lock().await;
        reset();
        let a = slots().try_acquire().expect("first slot");
        let b = slots().try_acquire().expect("second slot");
        let forks = AtomicU32::new(0);
        let started = Instant::now();
        let body = load_listed(&catalog(), "NVDA", false, |_| {
            forks.fetch_add(1, Ordering::SeqCst);
            async { None }
        })
        .await;
        drop(a);
        drop(b);
        assert!(started.elapsed() >= PERMIT_WAIT);
        assert_eq!(forks.load(Ordering::SeqCst), 0);
        assert_eq!(body.detail, "The community stream did not respond.");
        assert_eq!(body.mood.total, 0);
    }
}
