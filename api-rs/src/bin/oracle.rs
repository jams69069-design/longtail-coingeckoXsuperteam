//! Weekend Oracle service. Devnet only.
//!   oracle                 run: commit at 09:25 ET, resolve after 10:00 ET, on the first trading day after a weekend
//!   oracle simulate [--day YYYY-MM-DD]
//!                          dry run against recorded snapshots: builds commit and resolve, sends and writes nothing
//!   oracle verify          recompute every commit and resolve in data/anchors.json from the chain
//! The keypair path comes from ANCHOR_KEYPAIR; the secret is never printed.
use std::{path::PathBuf, time::Duration};

use jiff::Timestamp;
use longtail_api::{
    anchors,
    env,
    oracle::{self, Chain, DiskSnaps, Oracle, Sender, Snaps, OPEN_LOOKAHEAD_MS, PREDICTION_LOOKBACK_MS},
    session::{et_instant, et_parts, is_trading_day},
    solana::{Keypair, Rpc, DEVNET_RPC},
};

fn rpc() -> Rpc {
    let url = env::var("ANCHOR_RPC").unwrap_or_else(|| DEVNET_RPC.to_string());
    if !url.contains("devnet") {
        eprintln!("solo devnet: ANCHOR_RPC debe apuntar a un RPC de devnet");
        std::process::exit(2);
    }
    Rpc::new(&url)
}

fn keypair_path() -> PathBuf {
    env::var("ANCHOR_KEYPAIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(env::var("HOME").unwrap_or_else(|| ".".into())).join("dev/env/longtail/devnet-keypair.json"))
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

async fn run() -> Result<(), String> {
    let kp = Keypair::load(&keypair_path())?;
    let payer = kp.pubkey();
    let mut o = Oracle::new(Sender::Live { kp: Box::new(kp), rpc: rpc() }, oracle::load_weeks(), anchors::load(), Some(payer));
    println!("oracle running on devnet, payer {}", o.payer.as_deref().unwrap_or(""));
    o.save().map_err(|e| e.to_string())?;
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).map_err(|e| e.to_string())?;
    loop {
        let now = Timestamp::now().as_millisecond();
        if o.tick(now, &DiskSnaps).await
            && let Err(e) = o.save()
        {
            eprintln!("could not write oracle.json: {e}");
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(10)) => {}
            _ = term.recv() => return Ok(()),
            _ = tokio::signal::ctrl_c() => return Ok(()),
        }
    }
}

/// The most recent trading day (before today unless 10:05 ET has passed) that has both a prediction and an open snapshot.
fn default_day(now: i64) -> Option<(i32, u32, u32)> {
    let noon = {
        let p = et_parts(now);
        et_instant(p.year, p.month, p.day, 12, 0)
    };
    (0..10).find_map(|k| {
        let p = et_parts(noon - k * 86_400_000);
        if !is_trading_day(&p) {
            return None;
        }
        let plan = oracle::plan_for_day(p.year, p.month, p.day, true)?;
        let ready = now > plan.open_proxy + OPEN_LOOKAHEAD_MS && DiskSnaps.before(plan.commit_at, PREDICTION_LOOKBACK_MS).is_some() && DiskSnaps.after(plan.open_proxy, OPEN_LOOKAHEAD_MS).is_some();
        ready.then_some((p.year, p.month, p.day))
    })
}

async fn simulate(args: &[String]) -> Result<(), String> {
    let now = Timestamp::now().as_millisecond();
    let (y, m, d) = match flag(args, "--day") {
        Some(day) => {
            let mut it = day.split('-');
            let parse = |s: Option<&str>| s.and_then(|v| v.parse::<i64>().ok());
            (parse(it.next()).ok_or("--day YYYY-MM-DD")? as i32, parse(it.next()).ok_or("--day YYYY-MM-DD")? as u32, parse(it.next()).ok_or("--day YYYY-MM-DD")? as u32)
        }
        None => default_day(now).ok_or("no recorded day has both a 09:25 ET and a 10:00 ET snapshot")?,
    };
    let plan = oracle::plan_for_day(y, m, d, true).ok_or("invalid day")?;
    let date = format!("{y:04}-{m:02}-{d:02}");
    let mut o = Oracle::new(Sender::Dry, vec![oracle::WeekState::new(&date, &plan)], vec![], None);
    o.advance(0, plan.commit_at + 5_000, &DiskSnaps).await;
    o.advance(0, plan.open_proxy + 60_000, &DiskSnaps).await;
    let doc = o.document(now);
    let out = serde_json::json!({
        "simulated": true,
        "note": "Dry run: nothing was sent to devnet and nothing was written. Signatures are SIMULATED placeholders.",
        "day": date,
        "commitRecord": o.anchors.first().map(|a| &a.record),
        "commitHash": o.anchors.first().map(|a| &a.hash),
        "resolveRecord": o.anchors.get(1).map(|a| &a.record),
        "resolveHash": o.anchors.get(1).map(|a| &a.hash),
        "week": doc["weeks"][0],
        "scoreboard": doc["scoreboard"],
    });
    println!("{}", serde_json::to_string_pretty(&out).map_err(|e| e.to_string())?);
    if o.weeks[0].status == oracle::Status::Resolved { Ok(()) } else { Err(format!("the simulation ended as {:?}: {}", o.weeks[0].status, o.weeks[0].reason.clone().unwrap_or_default())) }
}

async fn verify() -> Result<(), String> {
    let rpc = rpc();
    let all: Vec<_> = anchors::load().into_iter().filter(|a| a.kind == "commit" || a.kind == "resolve").collect();
    if all.is_empty() {
        println!("no commit or resolve in data/anchors.json yet");
        return Ok(());
    }
    let mut failed = false;
    for a in &all {
        let chain = match rpc.transaction(&a.signature).await {
            Ok(tx) => Chain::of(&tx),
            Err(e) => {
                eprintln!("{}: {e}", a.signature);
                Chain { memo: None, block_time_ms: None }
            }
        };
        let mut bad = oracle::verify_anchor(a, &chain);
        if a.kind == "resolve" {
            match all.iter().find(|c| c.kind == "commit" && c.hash == a.record["commit"]["hash"].as_str().unwrap_or("")) {
                Some(c) => bad.extend(oracle::verify_pair(c, a)),
                None => bad.push("the commit it names is not in anchors.json".into()),
            }
        }
        failed |= !bad.is_empty();
        println!("{} {} {} {}", a.kind, a.record["week"]["firstTradingDay"].as_str().unwrap_or("?"), a.signature, if bad.is_empty() { "OK".to_string() } else { format!("FAILED: {}", bad.join("; ")) });
    }
    if failed { Err("verification failed".into()) } else { Ok(()) }
}

#[tokio::main]
async fn main() {
    env::var("PORT"); // touch env so .env files are read lazily the same way as the other binaries
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        None | Some("run") => run().await,
        Some("simulate") => simulate(&args).await,
        Some("verify") => verify().await,
        _ => Err("uso: oracle [run] | simulate [--day YYYY-MM-DD] | verify".into()),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
