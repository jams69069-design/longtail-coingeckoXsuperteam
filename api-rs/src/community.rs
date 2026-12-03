//! `GET /community?symbol=&kind=`: Stocktwits bullish/bearish tags for a symbol, read as a FOMO/FUD mood.
//! Ported from the former Node API (`api/src/community.ts`). The Node version shelled out to
//! `python3` + urllib because Stocktwits answers 403 to other HTTP clients; this uses the same
//! official Python with the same request. The symbol is validated (`[A-Z0-9]{1,12}`) before it is
//! passed as an argument, never through a shell. Cached 60 s per stream.
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;
use tokio::process::Command;

use crate::news::NewsMood;

const PYTHON: &str = r#"import sys,urllib.request
url=sys.argv[1]
req=urllib.request.Request(url,headers={"User-Agent":"247macro","Accept":"application/json"})

try:
    with urllib.request.urlopen(req, timeout=20) as res:
        sys.stdout.buffer.write(res.read())
except Exception:
    sys.exit(1)
"#;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Community {
    pub symbol: String,
    pub source: &'static str,
    pub mood: NewsMood,
    pub detail: String,
}

static CACHE: Mutex<Option<HashMap<String, (Instant, Community)>>> = Mutex::new(None);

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

fn empty(symbol: &str, stream: &str, detail: &str) -> Community {
    Community {
        symbol: if stream.is_empty() { symbol.to_string() } else { stream.to_string() },
        source: "stocktwits",
        mood: NewsMood { verdict: "neutral", index: 50.0, words: Vec::new(), up: 0, down: 0, total: 0 },
        detail: detail.to_string(),
    }
}

async fn read_stream(stream: &str) -> Option<Value> {
    let url = format!("https://api.stocktwits.com/api/2/streams/symbol/{stream}.json");
    let run = Command::new("python3").arg("-c").arg(PYTHON).arg(&url).kill_on_drop(true).output();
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

pub async fn load_community(symbol: &str, crypto: bool) -> Community {
    let stream = stream_symbol(symbol, crypto);
    if stream.is_empty() {
        return empty(symbol, &stream, "No symbol for this name. The needle stays in the middle.");
    }
    {
        let cache = CACHE.lock().unwrap();
        if let Some((at, body)) = cache.as_ref().and_then(|c| c.get(&stream)) {
            if at.elapsed() < Duration::from_secs(60) {
                return body.clone();
            }
        }
    }
    let Some(body) = read_stream(&stream).await else {
        return empty(symbol, &stream, "No Stocktwits stream for this name. The needle stays in the middle.");
    };
    let (bull, bear, plain) = count_tags(&body);
    let (mood, detail) = judge_tags(bull, bear, plain);
    let saved = Community { symbol: stream.clone(), source: "stocktwits", mood, detail };
    CACHE.lock().unwrap().get_or_insert_with(HashMap::new).insert(stream, (Instant::now(), saved.clone()));
    saved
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
