//! Parity: replay recorded CoinGecko responses through the Rust desk and compare
//! every field with the `desk` the TypeScript API stored in the same snapshot.
//! The stored TS desk is the oracle (the spec); `fetchedAt` is the only field
//! skipped because it is a wall-clock stamp. Numbers must agree within a small
//! relative tolerance, everything else exactly.
//!
//! `PARITY_LIMIT` (default 100) caps how many snapshots are replayed; they are
//! picked evenly across the available files. `data/sample/` always counts.
use std::{collections::HashMap, fs, path::PathBuf, sync::Arc};

use jiff::Timestamp;
use longtail_api::{
    cg::{Cg, CgError},
    desk::build_desk,
};
use serde_json::Value;

const REL_TOL: f64 = 1e-9;
const ABS_TOL: f64 = 1e-12;
const PRO_ORIGIN: &str = "https://pro-api.coingecko.com/api/v3";

#[derive(Default)]
struct Stats {
    fields: u64,
    numbers: u64,
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= ABS_TOL + REL_TOL * a.abs().max(b.abs())
}

fn compare(path: &str, expected: &Value, got: &Value, stats: &mut Stats, diffs: &mut Vec<String>) {
    match (expected, got) {
        (Value::Number(a), Value::Number(b)) => {
            stats.fields += 1;
            stats.numbers += 1;
            let (a, b) = (a.as_f64().unwrap(), b.as_f64().unwrap());
            if !close(a, b) {
                diffs.push(format!("{path}: ts={a} rust={b}"));
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            stats.fields += 1;
            if a.len() != b.len() {
                diffs.push(format!("{path}: array length ts={} rust={}", a.len(), b.len()));
                return;
            }
            for (i, (x, y)) in a.iter().zip(b).enumerate() {
                compare(&format!("{path}[{i}]"), x, y, stats, diffs);
            }
        }
        (Value::Object(a), Value::Object(b)) => {
            stats.fields += 1;
            for key in a.keys() {
                if path.is_empty() && key == "fetchedAt" {
                    continue;
                }
                match b.get(key) {
                    Some(y) => compare(&format!("{path}.{key}"), &a[key], y, stats, diffs),
                    None => diffs.push(format!("{path}.{key}: missing in rust")),
                }
            }
            for key in b.keys() {
                if !a.contains_key(key) {
                    diffs.push(format!("{path}.{key}: extra in rust"));
                }
            }
        }
        (a, b) if a == b => stats.fields += 1,
        (a, b) => {
            stats.fields += 1;
            diffs.push(format!("{path}: ts={a} rust={b}"));
        }
    }
}

fn snapshot_files() -> Vec<PathBuf> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../data");
    let mut files = Vec::new();
    let Ok(days) = fs::read_dir(&root) else { return files };
    for day in days.flatten() {
        if !day.path().is_dir() {
            continue;
        }
        for f in fs::read_dir(day.path()).into_iter().flatten().flatten() {
            if f.path().extension().is_some_and(|e| e == "json") {
                files.push(f.path());
            }
        }
    }
    files.sort();
    let limit: usize = std::env::var("PARITY_LIMIT").ok().and_then(|v| v.parse().ok()).unwrap_or(100);
    if files.len() > limit {
        let stride = files.len() as f64 / limit as f64;
        let mut picked: Vec<PathBuf> = (0..limit).map(|i| files[(i as f64 * stride) as usize].clone()).collect();
        for f in files.iter().filter(|f| f.to_string_lossy().contains("/sample/")) {
            if !picked.contains(f) {
                picked.push(f.clone());
            }
        }
        return picked;
    }
    files
}

#[tokio::test]
async fn rust_desk_matches_recorded_typescript_desk() {
    let files = snapshot_files();
    assert!(!files.is_empty(), "no snapshots found under data/ (data/sample/ is committed)");
    let mut stats = Stats::default();
    let mut compared = 0;
    let mut failures = Vec::new();
    for file in &files {
        let doc: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        assert_eq!(doc["schemaVersion"], 1, "{}", file.display());
        let Some(expected) = doc.get("desk").filter(|d| d.is_object()) else { continue };
        let captured_at = doc["capturedAt"].as_str().unwrap().parse::<Timestamp>().unwrap().as_millisecond();
        let mut responses: HashMap<String, Result<Arc<Value>, CgError>> = HashMap::new();
        for e in doc["endpoints"].as_array().unwrap() {
            let path = e["path"].as_str().unwrap().to_string();
            let status = e.get("status").and_then(Value::as_u64).map(|s| s as u16);
            let result = match (e["ok"].as_bool().unwrap(), e.get("body")) {
                (true, Some(body)) => Ok(Arc::new(body.clone())),
                _ => Err(CgError::new(status, e.get("error").and_then(Value::as_str).unwrap_or("recorded failure"))),
            };
            responses.entry(path).or_insert(result);
        }
        let cg = Cg::replay(responses, captured_at, PRO_ORIGIN);
        let desk = build_desk(&cg).await.expect("desk builds from a recorded ok snapshot");
        let got = serde_json::to_value(&desk).unwrap();
        let mut diffs = Vec::new();
        compare("", expected, &got, &mut stats, &mut diffs);
        compared += 1;
        for d in diffs {
            failures.push(format!("{}: {d}", file.file_name().unwrap().to_string_lossy()));
        }
    }
    println!(
        "parity: {compared} snapshots replayed, {} fields compared ({} numeric), {} discrepancies",
        stats.fields,
        stats.numbers,
        failures.len()
    );
    assert!(compared > 0, "no snapshot with a recorded desk");
    assert!(failures.is_empty(), "discrepancies (first 30):\n{}", failures.iter().take(30).cloned().collect::<Vec<_>>().join("\n"));
}
