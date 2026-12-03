//! Weekend backfill tool: pulls the hourly tokenized price history of every desk asset (top 8 by volume
//! plus the pinned MSTR and COIN) and writes `data/backfill/weekends.json`. See `backfill.rs` for the method.
//!
//!   docker compose run --rm backfill            # writes data/backfill/weekends.json
//!   cargo run --bin backfill -- --out some.json
use std::{fs, io, path::PathBuf};

use futures::FutureExt;
use longtail_api::{
    backfill::{self, Series},
    cg::Cg,
    desk::{desk_markets, map_pool, pairs},
    snapshots::data_dir,
};
use serde_json::Value;

const DAYS: u32 = 90;

fn out_path() -> PathBuf {
    let args: Vec<String> = std::env::args().collect();
    match args.iter().position(|a| a == "--out").and_then(|i| args.get(i + 1)) {
        Some(p) => PathBuf::from(p),
        None => data_dir().join("backfill").join("weekends.json"),
    }
}

fn write_atomic(path: &PathBuf, doc: &Value) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut bytes = serde_json::to_vec_pretty(doc).map_err(io::Error::other)?;
    bytes.push(b'\n');
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &bytes)?;
    fs::rename(&tmp, path)
}

#[tokio::main]
async fn main() {
    let cg = Cg::live();
    let rows = match desk_markets(&cg).await {
        Ok(rows) => rows,
        Err(e) => {
            eprintln!("could not list the desk assets: {}", e.message);
            std::process::exit(1);
        }
    };
    let rows = &rows;
    let cgr = &cg;
    let series: Vec<Series> = map_pool(rows.len(), 4, |i| {
        async move {
            let id = rows[i].get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let ticker = rows[i].get("symbol").and_then(Value::as_str).unwrap_or("").to_uppercase();
            let name = rows[i].get("name").and_then(Value::as_str).map(str::to_string);
            let path = format!("/rwas/{id}/market_chart?days={DAYS}&interval=hourly");
            match cgr.get(&path, std::time::Duration::ZERO).await {
                Ok(chart) => {
                    let points = pairs(chart.get("tokenized_prices")).into_iter().map(|(t, p)| (t as i64, p)).collect();
                    Series { id, ticker, name, points, error: None }
                }
                Err(e) => Series { id, ticker, name, points: vec![], error: Some(e.message) },
            }
        }
        .boxed()
    })
    .await;
    if series.iter().all(|s| s.error.is_some()) {
        eprintln!("no asset returned a price history");
        std::process::exit(1);
    }
    let doc = backfill::build(&series, cg.now_ms());
    let path = out_path();
    if let Err(e) = write_atomic(&path, &doc) {
        eprintln!("could not write {}: {e}", path.display());
        std::process::exit(1);
    }
    println!(
        "wrote {} assets={} weekends={} pooled={}",
        path.display(),
        series.len(),
        doc["weekends"].as_array().map_or(0, Vec::len),
        doc["summary"]["weekends"]
    );
}
