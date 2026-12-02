//! Anchor a bulletin to Solana DEVNET with the Memo program.
//!   anchor keygen | address | balance | airdrop [SOL] | selftest | send [--kind K] [--file F] | verify
//! Devnet only: mainnet is not implemented on purpose. The keypair path comes from
//! ANCHOR_KEYPAIR (default ~/dev/env/longtail/devnet-keypair.json); the secret is never printed.
use std::{path::PathBuf, time::Duration};

use jiff::Timestamp;
use longtail_api::{
    anchors::{self, Anchor},
    bulletin::{self, SnapRef},
    canon::hash_value,
    env,
    snapshots::{iso, list_snapshots},
    solana::{memo_of, memo_transaction, unsigned_memo_transaction, Keypair, Rpc, DEVNET_RPC},
};

fn keypair_path() -> PathBuf {
    env::var("ANCHOR_KEYPAIR").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(env::var("HOME").unwrap_or_else(|| ".".into())).join("dev/env/longtail/devnet-keypair.json")
    })
}

fn rpc() -> Rpc {
    let url = env::var("ANCHOR_RPC").unwrap_or_else(|| DEVNET_RPC.to_string());
    if !url.contains("devnet") {
        eprintln!("solo devnet: ANCHOR_RPC debe apuntar a un RPC de devnet");
        std::process::exit(2);
    }
    Rpc::new(&url)
}

fn explorer(sig: &str) -> String {
    format!("https://explorer.solana.com/tx/{sig}?cluster=devnet")
}

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

async fn send(args: &[String]) -> Result<(), String> {
    let kind = flag(args, "--kind").unwrap_or_else(|| "live".into());
    let now = Timestamp::now().as_millisecond();
    let (cur, prev): (SnapRef, Option<SnapRef>) = match flag(args, "--file") {
        Some(file) => {
            let info = list_snapshots().into_iter().find(|i| i.path == file).ok_or("snapshot no encontrado")?;
            (bulletin::read_snapshot(&info).ok_or("snapshot sin desk")?, None)
        }
        None => bulletin::select(&kind, now).ok_or_else(|| format!("todavía no hay datos grabados para el boletín '{kind}'"))?,
    };
    let captured_at = iso(Timestamp::from_millisecond(cur.captured_at_ms).map_err(|e| e.to_string())?);
    let bulletin = bulletin::generate(&kind, &cur, prev.as_ref());
    let record = anchors::build_record(&kind, &cur, &captured_at, bulletin);
    let hash = hash_value(&record);
    let memo = anchors::memo_for(&hash);
    let kp = Keypair::load(&keypair_path())?;
    let rpc = rpc();
    let tx = memo_transaction(&kp, rpc.latest_blockhash().await?, &memo);
    let signature = rpc.send(&tx).await?;
    println!("enviada {signature}");
    let slot = rpc.confirm(&signature, Duration::from_secs(90)).await?;
    anchors::append(Anchor {
        signature: signature.clone(),
        hash: hash.clone(),
        memo,
        cluster: "devnet".into(),
        kind,
        snapshot_file: cur.file.clone(),
        snapshot_sha256: cur.sha256.clone(),
        captured_at,
        anchored_at: iso(Timestamp::now()),
        slot,
        record,
    })
    .map_err(|e| e.to_string())?;
    println!("anclado en el slot {slot}\nhash {hash}\nsnapshot {}\n{}", cur.file, explorer(&signature));
    Ok(())
}

/// Proves the transaction layout against devnet without funds: simulate the memo
/// from a validator identity with signature checks off. Sends nothing.
async fn selftest() -> Result<(), String> {
    let rpc = rpc();
    let payer = rpc.some_funded_account().await?;
    let memo = anchors::memo_for(&"0".repeat(64));
    let tx = unsigned_memo_transaction(payer, rpc.latest_blockhash().await?, &memo);
    let logs = rpc.simulate_unsigned(&tx).await?;
    for line in &logs {
        println!("{line}");
    }
    if logs.iter().any(|l| l.contains("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr success")) { Ok(()) } else { Err("el Memo no terminó con éxito".into()) }
}

async fn verify() -> Result<(), String> {
    let rpc = rpc();
    let all = anchors::load();
    if all.is_empty() {
        println!("no hay anclas en data/anchors.json");
    }
    for a in all {
        let local = anchors::verify(&a);
        let chain = match rpc.transaction(&a.signature).await {
            Ok(tx) => memo_of(&tx).map(|m| m == a.memo),
            Err(e) => {
                eprintln!("{}: {e}", a.signature);
                None
            }
        };
        println!("{} hash={:?} snapshot={:?} memoOnChain={:?}", a.signature, local.hash_matches, local.snapshot_matches, chain);
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    env::var("PORT"); // touch env so .env files are read lazily the same way as the other binaries
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("keygen") => Keypair::generate(&keypair_path()).map(|kp| println!("devnet pubkey {}", kp.pubkey())),
        Some("address") => Keypair::load(&keypair_path()).map(|kp| println!("{}", kp.pubkey())),
        Some("balance") => match Keypair::load(&keypair_path()) {
            Ok(kp) => rpc().balance(&kp.pubkey()).await.map(|l| println!("{} lamports (devnet)", l)),
            Err(e) => Err(e),
        },
        Some("airdrop") => match Keypair::load(&keypair_path()) {
            Ok(kp) => {
                let sol: f64 = args.get(1).and_then(|v| v.parse().ok()).unwrap_or(1.0);
                let rpc = rpc();
                match rpc.airdrop(&kp.pubkey(), (sol * 1e9) as u64).await {
                    Ok(sig) => rpc.confirm(&sig, Duration::from_secs(90)).await.map(|_| println!("airdrop confirmado {sig}")),
                    Err(e) => Err(e),
                }
            }
            Err(e) => Err(e),
        },
        Some("selftest") => selftest().await,
        Some("send") => send(&args).await,
        Some("verify") => verify().await,
        _ => Err("uso: anchor keygen | address | balance | airdrop [SOL] | selftest | send [--kind live|open|close|weekend] [--file data/...json] | verify".into()),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
