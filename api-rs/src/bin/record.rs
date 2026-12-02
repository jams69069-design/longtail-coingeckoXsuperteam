//! Snapshot recorder: every RECORD_INTERVAL_MS (default 15 min) it saves the raw
//! CoinGecko responses the desk used plus the computed desk, schema v1.
use std::time::{Duration, Instant};

use jiff::Timestamp;
use longtail_api::{
    cg::Cg,
    desk::build_desk,
    env,
    snapshots::{data_dir, iso, write_snapshot, Document, SCHEMA_VERSION},
};
use tokio::signal::unix::{signal, SignalKind};

async fn capture_once(cg: &Cg) {
    let captured_at = Timestamp::now();
    cg.begin_capture();
    let result = build_desk(cg).await;
    let endpoints = cg.end_capture();
    let (error, desk) = match result {
        Ok(desk) => (None, Some(desk)),
        Err(e) => {
            eprintln!("snapshot failed: {}", e.message);
            (Some(e.message), None)
        }
    };
    let failed = endpoints.iter().filter(|e| !e.ok).count();
    let total = endpoints.len();
    let doc = Document { schema_version: SCHEMA_VERSION, captured_at: iso(captured_at), ok: error.is_none(), error, endpoints, desk };
    match write_snapshot(&doc, captured_at) {
        Ok(file) => println!("wrote {} endpoints={total} failed={failed} desk={}", file.relative, if doc.ok { "ok" } else { "error" }),
        Err(e) => eprintln!("could not write snapshot: {e}"),
    }
}

async fn run_loop(cg: &Cg, interval: Duration) {
    loop {
        let started = Instant::now();
        capture_once(cg).await;
        let wait = interval.saturating_sub(started.elapsed()).max(Duration::from_secs(5));
        tokio::time::sleep(wait).await;
    }
}

#[tokio::main]
async fn main() {
    let interval = Duration::from_millis(env::var("RECORD_INTERVAL_MS").and_then(|v| v.parse().ok()).unwrap_or(15 * 60 * 1000));
    let once = std::env::args().any(|a| a == "--once");
    let cg = Cg::live();
    println!("recorder interval={}ms schema=v{SCHEMA_VERSION} data={}", interval.as_millis(), data_dir().display());
    if once {
        capture_once(&cg).await;
        return;
    }
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    tokio::select! {
        _ = run_loop(&cg, interval) => {},
        _ = tokio::signal::ctrl_c() => println!("recorder stopping"),
        _ = term.recv() => println!("recorder stopping"),
    }
}
