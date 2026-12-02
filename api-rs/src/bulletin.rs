//! Bulletins built only from recorded snapshot data: biggest gap, parity break,
//! off-hours liquidity, treasury score changes. No number here is typed in by
//! hand; every figure comes from the `desk` stored in a snapshot.
use std::fs;

use jiff::Timestamp;
use serde_json::{json, Map, Value};

use crate::{
    session::{last_session_close, last_week_open, next_session_open},
    snapshots::{data_dir, iso, list_snapshots, SnapshotInfo},
};

pub struct SnapRef {
    /// Path relative to the repo, as listed by `/snapshots` (`data/YYYY-MM-DD/<name>.json`).
    pub file: String,
    pub captured_at_ms: i64,
    pub desk: Value,
    pub sha256: String,
    pub insights: Vec<Value>,
}

fn r4(x: f64) -> Value {
    if !x.is_finite() {
        return Value::Null;
    }
    serde_json::Number::from_f64((x * 1e4).round() / 1e4).map_or(Value::Null, Value::Number)
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn pct(x: f64) -> String {
    format!("{x:+.2}%")
}

/// kind: `open`, `close`, `weekend` or `live`.
pub fn generate(kind: &str, cur: &SnapRef, prev: Option<&SnapRef>) -> Value {
    let assets = arr(&cur.desk, "assets");
    let companies = arr(&cur.desk, "companies");

    let mut by_gap: Vec<&Value> = assets.iter().filter(|a| num(a, "gap").is_some()).collect();
    by_gap.sort_by(|a, b| num(b, "gap").unwrap().abs().total_cmp(&num(a, "gap").unwrap().abs()));
    let gaps: Vec<Value> = by_gap
        .iter()
        .take(3)
        .map(|a| json!({"id": s(a,"id"), "ticker": s(a,"ticker"), "gap": r4(num(a,"gap").unwrap()), "priceNow": r4(num(a,"priceNow").unwrap_or(f64::NAN)), "sessionClose": r4(num(a,"sessionClose").unwrap_or(f64::NAN))}))
        .collect();

    let mut by_parity: Vec<&Value> = assets.iter().filter(|a| num(a, "paritySpan").is_some_and(|p| p > 0.0)).collect();
    by_parity.sort_by(|a, b| num(b, "paritySpan").unwrap().total_cmp(&num(a, "paritySpan").unwrap()));
    let parity: Vec<Value> = by_parity
        .iter()
        .take(3)
        .map(|a| json!({"id": s(a,"id"), "ticker": s(a,"ticker"), "paritySpan": r4(num(a,"paritySpan").unwrap()), "issuers": arr(a,"issuers").len()}))
        .collect();

    let prev_assets = prev.map(|p| arr(&p.desk, "assets")).unwrap_or(&[]);
    let find = |list: &'_ [Value], id: &str| -> Option<Value> { list.iter().find(|x| s(x, "id") == id).cloned() };
    let (liquidity_mode, liquidity): (&str, Vec<Value>) = if prev.is_some() {
        let mut rows: Vec<(f64, Value)> = assets
            .iter()
            .filter_map(|a| {
                let before = find(prev_assets, s(a, "id"))?;
                let (now, was) = (num(a, "liquidity")?, num(&before, "liquidity")?);
                Some((now - was, json!({"id": s(a,"id"), "ticker": s(a,"ticker"), "ratioNow": r4(now), "ratioBefore": r4(was), "change": r4(now - was)})))
            })
            .collect();
        rows.sort_by(|a, b| a.0.total_cmp(&b.0));
        ("drop", rows.into_iter().filter(|(d, _)| *d < 0.0).take(3).map(|(_, v)| v).collect())
    } else {
        let mut rows: Vec<&Value> = assets.iter().filter(|a| num(a, "liquidity").is_some_and(|l| l > 0.0)).collect();
        rows.sort_by(|a, b| num(a, "liquidity").unwrap().total_cmp(&num(b, "liquidity").unwrap()));
        ("lowest", rows.iter().take(3).map(|a| json!({"id": s(a,"id"), "ticker": s(a,"ticker"), "ratioNow": r4(num(a,"liquidity").unwrap())})).collect())
    };

    let prev_companies = prev.map(|p| arr(&p.desk, "companies")).unwrap_or(&[]);
    let mut changes: Vec<(f64, Value)> = companies
        .iter()
        .filter_map(|c| {
            let before = find(prev_companies, s(c, "id"))?;
            let (to, from) = (num(c, "score")?, num(&before, "score")?);
            (to != from).then(|| ((to - from).abs(), json!({"id": s(c,"id"), "name": s(c,"name"), "coin": s(c,"coin"), "from": from as i64, "to": to as i64})))
        })
        .collect();
    changes.sort_by(|a, b| b.0.total_cmp(&a.0));
    let score_changes: Vec<Value> = changes.into_iter().take(3).map(|(_, v)| v).collect();

    let mut by_score: Vec<&Value> = companies.iter().filter(|c| num(c, "score").is_some()).collect();
    by_score.sort_by(|a, b| num(b, "score").unwrap().total_cmp(&num(a, "score").unwrap()));
    let treasury: Vec<Value> = by_score
        .iter()
        .take(3)
        .map(|c| json!({"id": s(c,"id"), "name": s(c,"name"), "coin": s(c,"coin"), "score": num(c,"score").unwrap() as i64}))
        .collect();

    let at = cur.captured_at_ms;
    let mut session = Map::new();
    session.insert("lastClose".into(), json!(iso(Timestamp::from_millisecond(last_session_close(at)).unwrap())));
    if let Some(open) = last_week_open(at) {
        session.insert("lastWeekOpen".into(), json!(iso(Timestamp::from_millisecond(open).unwrap())));
    }
    session.insert("nextOpen".into(), json!(iso(Timestamp::from_millisecond(next_session_open(at)).unwrap())));

    let title = match kind {
        "open" => "Apertura NYSE",
        "close" => "Cierre NYSE",
        "weekend" => "Fin de semana en Solana",
        _ => "Estado actual",
    };
    let mut lines = vec![format!("{title} · {}", iso(Timestamp::from_millisecond(at).unwrap()))];
    if let Some(g) = gaps.first() {
        lines.push(format!("Mayor gap: {} {} contra el último cierre.", g["ticker"].as_str().unwrap_or(""), pct(g["gap"].as_f64().unwrap_or(0.0))));
    }
    if let Some(p) = parity.first() {
        lines.push(format!("Mayor diferencia entre emisores: {} con {:.2}% de rango.", p["ticker"].as_str().unwrap_or(""), p["paritySpan"].as_f64().unwrap_or(0.0)));
    }
    if let Some(l) = liquidity.first() {
        let verb = if liquidity_mode == "drop" { "Mayor caída de liquidez fuera de horario" } else { "Menor liquidez fuera de horario" };
        lines.push(format!("{verb}: {} (ratio {:.2}).", l["ticker"].as_str().unwrap_or(""), l["ratioNow"].as_f64().unwrap_or(0.0)));
    }
    if let Some(c) = score_changes.first() {
        lines.push(format!("Cambio de score: {} {} → {}.", c["name"].as_str().unwrap_or(""), c["from"], c["to"]));
    } else if let Some(t) = treasury.first() {
        lines.push(format!("Treasury más frágil: {} ({}) con score {}.", t["name"].as_str().unwrap_or(""), t["coin"].as_str().unwrap_or(""), t["score"]));
    }
    let insights = cur.insights.clone();
    if let Some(first) = insights.first() {
        if let Some(title) = first.get("title").and_then(Value::as_str) {
            lines.push(format!("Contexto CoinGecko: {title}"));
        }
    }
    lines.push("Datos: CoinGecko. Solo informativo.".into());

    json!({
        "v": 1,
        "kind": kind,
        "source": "coingecko",
        "capturedAt": iso(Timestamp::from_millisecond(at).unwrap()),
        "compareTo": prev.map(|p| p.file.clone()),
        "session": session,
        "gaps": gaps,
        "parity": parity,
        "liquidity": {"mode": liquidity_mode, "items": liquidity},
        "scoreChanges": score_changes,
        "treasury": treasury,
        "text": lines.join("\n"),
        "insights": insights,
    })
}

fn info_time(i: &SnapshotInfo) -> i64 {
    i.captured_at.parse::<Timestamp>().map_or(0, |t| t.as_millisecond())
}

pub fn read_snapshot(info: &SnapshotInfo) -> Option<SnapRef> {
    let rel = info.path.strip_prefix("data/")?;
    let bytes = fs::read(data_dir().join(rel)).ok()?;
    let doc: Value = serde_json::from_slice(&bytes).ok()?;
    let desk = doc.get("desk").filter(|d| d.is_object())?.clone();
    let empty: Vec<Value> = Vec::new();
    let endpoints = doc.get("endpoints").and_then(Value::as_array).unwrap_or(&empty);
    let insights = crate::insights::from_endpoints(endpoints, &crate::insights::watch_ids(&desk));
    Some(SnapRef { file: info.path.clone(), captured_at_ms: info_time(info), desk, sha256: crate::canon::sha256_hex(&bytes), insights })
}

/// Live captures only (the committed `sample` copy is skipped), oldest first.
fn captures() -> Vec<SnapshotInfo> {
    let mut all: Vec<SnapshotInfo> = list_snapshots().into_iter().filter(|i| !i.path.starts_with("data/sample/")).collect();
    all.sort_by_key(info_time);
    all
}

fn closest(list: &[SnapshotInfo], target: i64, max_distance_ms: i64) -> Option<&SnapshotInfo> {
    list.iter().filter(|i| (info_time(i) - target).abs() <= max_distance_ms).min_by_key(|i| (info_time(i) - target).abs())
}

const HALF_HOUR: i64 = 30 * 60_000;

/// Snapshot pair for a bulletin kind as of `now_ms`, or `None` while the data does not exist yet.
///  - close:   first capture around the last 16:00 ET close, compared with the one around that day's 09:30 open.
///  - open:    capture around the last 09:30 ET open (week or day), compared with the capture around the close before it.
///  - weekend: the last capture before the next open once the market is closed for the weekend, compared with Friday's close capture.
///  - live:    newest capture, compared with the oldest one in the previous 24 h.
pub fn select(kind: &str, now_ms: i64) -> Option<(SnapRef, Option<SnapRef>)> {
    let all = captures();
    let pick = |i: &SnapshotInfo| read_snapshot(i);
    match kind {
        "live" => {
            let latest = all.iter().rev().find_map(pick)?;
            let prev = all.iter().filter(|i| info_time(i) >= latest.captured_at_ms - 24 * 3_600_000 && info_time(i) < latest.captured_at_ms - 15 * 60_000).find_map(pick);
            Some((latest, prev))
        }
        "close" => {
            let close = last_session_close(now_ms);
            let cur = pick(closest(&all, close, HALF_HOUR)?)?;
            let day_open = close - 6 * 3_600_000 - 30 * 60_000;
            let prev = closest(&all, day_open, HALF_HOUR).and_then(pick);
            Some((cur, prev))
        }
        "open" => {
            let close = last_session_close(now_ms);
            let open = next_session_open(close);
            if open > now_ms {
                return None;
            }
            let cur = pick(closest(&all, open, HALF_HOUR)?)?;
            let prev = closest(&all, close, HALF_HOUR).and_then(pick);
            Some((cur, prev))
        }
        "weekend" => {
            let close = last_session_close(now_ms);
            let open = next_session_open(close);
            if open - close < 48 * 3_600_000 {
                return None;
            }
            let cur = all.iter().rev().filter(|i| info_time(i) > close && info_time(i) < open).find_map(pick)?;
            let prev = closest(&all, close, HALF_HOUR).and_then(pick);
            Some((cur, prev))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap(file: &str, at: i64, desk: Value) -> SnapRef {
        SnapRef { file: file.into(), captured_at_ms: at, desk, sha256: String::new(), insights: vec![] }
    }

    #[test]
    fn bulletin_ranks_only_what_the_desk_contains() {
        let cur = snap(
            "data/x/a.json",
            1_796_000_000_000,
            json!({
                "assets": [
                    {"id":"a","ticker":"AAA","gap":-2.5,"priceNow":9.0,"sessionClose":10.0,"paritySpan":0.5,"issuers":[{},{}],"liquidity":0.2},
                    {"id":"b","ticker":"BBB","gap":1.0,"priceNow":11.0,"sessionClose":10.0,"paritySpan":0.0,"issuers":[{}],"liquidity":0.5}
                ],
                "companies": [{"id":"c1","name":"Co","coin":"BTC","score":40},{"id":"c2","name":"Dos","coin":"ETH","score":70}]
            }),
        );
        let prev = snap(
            "data/x/p.json",
            1_795_000_000_000,
            json!({
                "assets": [{"id":"a","ticker":"AAA","liquidity":0.6},{"id":"b","ticker":"BBB","liquidity":0.4}],
                "companies": [{"id":"c1","name":"Co","coin":"BTC","score":35},{"id":"c2","name":"Dos","coin":"ETH","score":70}]
            }),
        );
        let b = generate("weekend", &cur, Some(&prev));
        assert_eq!(b["gaps"][0]["ticker"], "AAA");
        assert_eq!(b["gaps"][0]["gap"], -2.5);
        assert_eq!(b["parity"][0]["ticker"], "AAA");
        assert_eq!(b["liquidity"]["mode"], "drop");
        assert_eq!(b["liquidity"]["items"][0]["ticker"], "AAA");
        assert_eq!(b["liquidity"]["items"].as_array().unwrap().len(), 1);
        assert_eq!(b["scoreChanges"][0]["from"], 35);
        assert_eq!(b["scoreChanges"][0]["to"], 40);
        assert_eq!(b["treasury"][0]["id"], "c2");
        assert!(b["text"].as_str().unwrap().contains("Mayor gap: AAA -2.50%"));
        assert_eq!(b["compareTo"], "data/x/p.json");
    }

    #[test]
    fn without_a_previous_snapshot_liquidity_shows_the_lowest_ratio() {
        let cur = snap("f", 1_796_000_000_000, json!({"assets":[{"id":"a","ticker":"AAA","gap":0.1,"liquidity":0.3},{"id":"b","ticker":"BBB","gap":0.2,"liquidity":0.1}],"companies":[]}));
        let b = generate("live", &cur, None);
        assert_eq!(b["liquidity"]["mode"], "lowest");
        assert_eq!(b["liquidity"]["items"][0]["ticker"], "BBB");
        assert_eq!(b["scoreChanges"].as_array().unwrap().len(), 0);
        assert!(b["compareTo"].is_null());
        assert_eq!(b["insights"].as_array().unwrap().len(), 0);
        assert!(!b["text"].as_str().unwrap().contains("Contexto CoinGecko"));
    }

    #[test]
    fn relevant_insights_become_bulletin_context() {
        let mut cur = snap("f", 1_796_000_000_000, json!({"assets":[{"id":"gold","ticker":"XAU","gap":0.1,"liquidity":0.3}],"companies":[]}));
        cur.insights = vec![json!({"title":"Solana Tokenized Equity Wallets See 25x Growth","description":"…","relatedCoinIds":["solana"],"postedAt":"2026-12-02T03:56:00Z"})];
        let b = generate("live", &cur, None);
        assert_eq!(b["insights"][0]["title"], "Solana Tokenized Equity Wallets See 25x Growth");
        assert!(b["text"].as_str().unwrap().contains("Contexto CoinGecko: Solana Tokenized Equity Wallets See 25x Growth"));
    }
}
