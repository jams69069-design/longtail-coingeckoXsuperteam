//! Snapshot recorder, schema v1. Cadence: every 15 min, every minute around the Friday close and
//! the Monday open (see `cadence.rs`). After every attempt it rewrites `data/status.json`.
use std::time::{Duration, Instant};

use jiff::Timestamp;
use longtail_api::{
    cadence::{self, CadenceConfig},
    cg::Cg,
    desk::build_desk,
    env,
    snapshots::{data_dir, iso, write_snapshot, Document, SCHEMA_VERSION},
    status::Status,
};
use tokio::signal::unix::{signal, SignalKind};

/// During the 1-minute windows, cache entries older than this are refetched.
const FAST_TTL_CAP: Duration = Duration::from_secs(45);

/// One capture. Returns the relative file name on success, or the error text.
async fn capture_once(cg: &Cg) -> Result<String, String> {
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
        Ok(file) => {
            println!("wrote {} endpoints={total} failed={failed} desk={}", file.relative, if doc.ok { "ok" } else { "error" });
            match doc.error {
                None => Ok(file.relative),
                Some(message) => Err(message),
            }
        }
        Err(e) => {
            eprintln!("could not write snapshot: {e}");
            Err(format!("no se pudo escribir el snapshot: {e}"))
        }
    }
}

/// Capture, then record the outcome in `status.json` (a failure to write the status is only logged).
async fn attempt(cg: &Cg, cfg: &CadenceConfig, status: &mut Status) {
    let mode = cadence::mode_at(cg.now_ms(), cfg);
    cg.set_ttl_cap(mode.is_fast().then_some(FAST_TTL_CAP));
    let result = capture_once(cg).await;
    let now = iso(cg.now_ts());
    let cadence = cadence::describe(mode, cfg);
    match result {
        Ok(file) => status.record_ok(&now, &file, cadence),
        Err(message) => status.record_error(&now, &message, env::api_key().as_deref(), cadence),
    }
    if let Err(e) = status.write(&data_dir()) {
        eprintln!("could not write status.json: {e}");
    }
}

async fn run_loop(cg: &Cg, cfg: CadenceConfig, mut status: Status) {
    loop {
        let started = Instant::now();
        let start_ms = cg.now_ms();
        attempt(cg, &cfg, &mut status).await;
        let wait = cadence::next_delay(start_ms, &cfg).saturating_sub(started.elapsed()).max(Duration::from_secs(5));
        tokio::time::sleep(wait).await;
    }
}

#[tokio::main]
async fn main() {
    let cfg = CadenceConfig::from_env();
    let once = std::env::args().any(|a| a == "--once");
    let cg = Cg::live();
    println!(
        "recorder slow={}s fast={}s windows={} schema=v{SCHEMA_VERSION} data={}",
        cfg.slow.as_secs(),
        cfg.fast.as_secs(),
        if cfg.windows_enabled { "on" } else { "off" },
        data_dir().display()
    );
    let mut status = Status::load(&data_dir());
    if once {
        attempt(&cg, &cfg, &mut status).await;
        return;
    }
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    tokio::select! {
        _ = run_loop(&cg, cfg, status) => {},
        _ = tokio::signal::ctrl_c() => println!("recorder stopping"),
        _ = term.recv() => println!("recorder stopping"),
    }
}
