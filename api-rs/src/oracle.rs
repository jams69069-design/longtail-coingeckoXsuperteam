//! Weekend Oracle (devnet). Every first trading day after a weekend the tokenized price recorded
//! up to 09:25 ET is committed to Solana DEVNET (Memo, `kind: commit`) BEFORE the market opens.
//! After 10:00 ET the tokenized price of that minute is the open proxy, the errors are computed with
//! the same formulas as `backfill.rs` and a `resolve` record that names the commit is anchored too.
//!
//! * prediction: `priceNow` of the last snapshot captured at or before 09:25 ET (at most 10 min earlier)
//! * baseline ("no move"): `priceNow` of the snapshot at or before the Friday 16:00 ET close (at most 10 min
//!   earlier); when none was recorded, the desk's `sessionClose` of the prediction snapshot, and the
//!   record says which one was used
//! * open proxy: `priceNow` of the first snapshot captured at or after 10:00 ET (at most 5 min later)
//! * a commit that has not gone out by 09:30 ET is marked `missed` and is never sent late
use std::{collections::BTreeMap, fs, io, time::Duration};

use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    anchors::{self, Anchor, TAG},
    backfill::{summarize, Outcome},
    bulletin::{read_snapshot, SnapRef},
    canon::hash_value,
    session::{et_instant, et_parts, is_first_trading_day_of_week, last_session_close, weekend_points},
    snapshots::{data_dir, iso, list_snapshots, SnapshotInfo},
    solana::{memo_of, memo_transaction, Keypair, Rpc},
};

pub const FILE_NAME: &str = "oracle.json";
pub const SCHEMA_VERSION: u32 = 1;
pub const PREDICTION_LOOKBACK_MS: i64 = 10 * 60_000;
pub const BASELINE_LOOKBACK_MS: i64 = 10 * 60_000;
pub const OPEN_LOOKAHEAD_MS: i64 = 5 * 60_000;
/// A sent transaction that is still unconfirmed after this long is dropped (its blockhash has expired).
const PENDING_GIVE_UP_MS: i64 = 3 * 60_000;

// ---------------------------------------------------------------------------------------------
// Calendar

/// The instants of one week, epoch milliseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    /// Last regular close before the weekend (16:00 ET).
    pub friday_close: i64,
    /// 09:25 ET on the first trading day: the prediction is the last snapshot at or before this.
    pub commit_at: i64,
    /// 09:30 ET: a commit not sent before this is `missed`.
    pub cutoff: i64,
    /// 10:00 ET: the open proxy.
    pub open_proxy: i64,
}

pub fn date_of(t: i64) -> String {
    let p = et_parts(t);
    format!("{:04}-{:02}-{:02}", p.year, p.month, p.day)
}

fn ts(t: i64) -> String {
    iso(Timestamp::from_millisecond(t).unwrap_or(Timestamp::UNIX_EPOCH))
}

fn parse_ms(text: &str) -> Option<i64> {
    text.parse::<Timestamp>().ok().map(|t| t.as_millisecond())
}

/// Plan for a New York calendar day. Without `force` the day must follow a full weekend;
/// `force` (simulation only) accepts any day and takes the previous regular close as Friday.
pub fn plan_for_day(year: i32, month: u32, day: u32, force: bool) -> Option<Plan> {
    let open = et_instant(year, month, day, 9, 30);
    let friday_close = if force { last_session_close(open - 1) } else { weekend_points(open)?.close };
    Some(Plan { friday_close, commit_at: et_instant(year, month, day, 9, 25), cutoff: open, open_proxy: et_instant(year, month, day, 10, 0) })
}

fn plan_for_date(date: &str, force: bool) -> Option<Plan> {
    let mut it = date.split('-');
    let (y, m, d) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    plan_for_day(y, m, d, force)
}

/// The plan of today's New York date when today is the first trading day after a weekend.
pub fn plan_for_today(now: i64) -> Option<(String, Plan)> {
    let p = et_parts(now);
    if !is_first_trading_day_of_week(&p) {
        return None;
    }
    plan_for_day(p.year, p.month, p.day, false).map(|plan| (format!("{:04}-{:02}-{:02}", p.year, p.month, p.day), plan))
}

/// The next commit time strictly after `now`.
pub fn next_commit(now: i64) -> Option<(String, Plan)> {
    let p = et_parts(now);
    let noon = et_instant(p.year, p.month, p.day, 12, 0);
    (0..21).find_map(|k| {
        let (date, plan) = plan_for_today(noon + k * 86_400_000)?;
        (plan.commit_at > now).then_some((date, plan))
    })
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pending,
    Committed,
    Resolved,
    Missed,
    Unresolved,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    Idle,
    Wait,
    Commit,
    Missed,
    Resolve,
}

/// What a week needs at `now`. Pure: the data checks happen where the step is executed.
pub fn step(plan: &Plan, status: Status, now: i64) -> Step {
    match status {
        Status::Resolved | Status::Missed | Status::Unresolved => Step::Idle,
        Status::Pending if now < plan.commit_at => Step::Wait,
        Status::Pending if now < plan.cutoff => Step::Commit,
        Status::Pending => Step::Missed,
        Status::Committed if now < plan.open_proxy => Step::Wait,
        Status::Committed => Step::Resolve,
    }
}

// ---------------------------------------------------------------------------------------------
// Snapshots

pub trait Snaps {
    /// The newest snapshot with a desk captured in `[target - max_ms, target]`.
    fn before(&self, target: i64, max_ms: i64) -> Option<SnapRef>;
    /// The oldest snapshot with a desk captured in `[target, target + max_ms]`.
    fn after(&self, target: i64, max_ms: i64) -> Option<SnapRef>;
}

pub struct DiskSnaps;

fn info_time(i: &SnapshotInfo) -> i64 {
    parse_ms(&i.captured_at).unwrap_or(0)
}

fn candidates(from: i64, to: i64) -> Vec<SnapshotInfo> {
    let mut v: Vec<SnapshotInfo> = list_snapshots().into_iter().filter(|i| !i.path.starts_with("data/sample/")).filter(|i| (from..=to).contains(&info_time(i))).collect();
    v.sort_by_key(info_time);
    v
}

impl Snaps for DiskSnaps {
    fn before(&self, target: i64, max_ms: i64) -> Option<SnapRef> {
        candidates(target - max_ms, target).iter().rev().find_map(read_snapshot)
    }
    fn after(&self, target: i64, max_ms: i64) -> Option<SnapRef> {
        candidates(target, target + max_ms).iter().find_map(read_snapshot)
    }
}

// ---------------------------------------------------------------------------------------------
// Records

fn price(v: &Value, k: &str) -> Option<f64> {
    v.get(k)?.as_f64().filter(|x| x.is_finite() && *x > 0.0)
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn desk_assets(desk: &Value) -> &[Value] {
    desk.get("assets").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn find_asset<'a>(desk: &'a Value, id: &str) -> Option<&'a Value> {
    desk_assets(desk).iter().find(|a| text(a, "id") == id)
}

fn snap_json(s: &SnapRef) -> Value {
    json!({"file": s.file, "sha256": s.sha256, "capturedAt": ts(s.captured_at_ms)})
}

fn week_json(plan: &Plan) -> Value {
    json!({
        "lastTradingDay": date_of(plan.friday_close),
        "firstTradingDay": date_of(plan.cutoff),
        "fridayClose": ts(plan.friday_close),
        "commitAt": ts(plan.commit_at),
        "cutoff": ts(plan.cutoff),
        "openProxyAt": ts(plan.open_proxy),
    })
}

fn skipped(id: &str, ticker: &str, reason: &str) -> Value {
    json!({"id": id, "ticker": ticker, "status": "skipped", "reason": reason})
}

/// The record that is hashed and anchored before the open.
pub fn build_commit(plan: &Plan, pred: &SnapRef, friday: Option<&SnapRef>) -> Result<Value, String> {
    let mut assets = Vec::new();
    let mut ok = 0;
    for a in desk_assets(&pred.desk) {
        let (id, ticker) = (text(a, "id"), text(a, "ticker"));
        let Some(prediction) = price(a, "priceNow") else {
            assets.push(skipped(id, ticker, "no tokenized price in the snapshot"));
            continue;
        };
        let from_friday = friday.and_then(|s| find_asset(&s.desk, id)).and_then(|x| price(x, "priceNow"));
        let (baseline, source) = match from_friday {
            Some(p) => (p, "snapshot"),
            // sessionClose equal to the live price is the desk's own fallback when the history has no point: not a close.
            None => match price(a, "sessionClose").filter(|c| *c != prediction) {
                Some(c) => (c, "desk.sessionClose"),
                None => {
                    assets.push(skipped(id, ticker, "no Friday close available"));
                    continue;
                }
            },
        };
        ok += 1;
        assets.push(json!({"id": id, "ticker": ticker, "status": "ok", "prediction": prediction, "baseline": baseline, "baselineSource": source}));
    }
    if ok == 0 {
        return Err("no asset has both a prediction and a baseline".into());
    }
    Ok(json!({
        "v": 1,
        "tag": TAG,
        "kind": "commit",
        "week": week_json(plan),
        "snapshot": snap_json(pred),
        "baselineSnapshot": friday.map_or(Value::Null, snap_json),
        "assets": assets,
    }))
}

fn result_json(id: &str, ticker: &str, prediction: f64, baseline: f64, source: &str, open: f64) -> Value {
    let o = Outcome { friday: baseline, sunday: prediction, monday: open };
    json!({
        "id": id,
        "ticker": ticker,
        "status": "ok",
        "prediction": prediction,
        "baseline": baseline,
        "baselineSource": source,
        "open": open,
        "impliedMovePct": o.implied_move_pct(),
        "actualMovePct": o.actual_move_pct(),
        "impliedErrorPct": o.implied_error_pct(),
        "baselineErrorPct": o.baseline_error_pct(),
        "directionHit": o.direction_hit(),
        "impliedBeatsBaseline": o.implied_beats_baseline(),
    })
}

/// Per-asset results from a commit record and the open prices (`open_of(id)`).
pub fn resolve_assets(commit_record: &Value, open_of: &dyn Fn(&str) -> Option<f64>) -> Vec<Value> {
    let list = commit_record.get("assets").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    list.iter()
        .map(|a| {
            let (id, ticker) = (text(a, "id"), text(a, "ticker"));
            if text(a, "status") != "ok" {
                return skipped(id, ticker, "not committed");
            }
            match (price(a, "prediction"), price(a, "baseline"), open_of(id)) {
                (Some(p), Some(b), Some(o)) => result_json(id, ticker, p, b, text(a, "baselineSource"), o),
                _ => skipped(id, ticker, "no tokenized price at the open proxy"),
            }
        })
        .collect()
}

/// The record anchored after 10:00 ET. It names the commit by signature and hash.
pub fn build_resolve(plan: &Plan, commit_record: &Value, commit_signature: &str, commit_hash: &str, open: &SnapRef) -> Result<Value, String> {
    let assets = resolve_assets(commit_record, &|id| find_asset(&open.desk, id).and_then(|a| price(a, "priceNow")));
    if !assets.iter().any(|a| text(a, "status") == "ok") {
        return Err("no asset has a price at the open proxy".into());
    }
    Ok(json!({
        "v": 1,
        "tag": TAG,
        "kind": "resolve",
        "week": week_json(plan),
        "commit": {"signature": commit_signature, "hash": commit_hash},
        "snapshot": snap_json(open),
        "assets": assets,
    }))
}

fn outcomes_of(assets: &[Value]) -> Vec<(String, String, Outcome)> {
    assets
        .iter()
        .filter(|a| text(a, "status") == "ok")
        .filter_map(|a| Some((text(a, "id").to_string(), text(a, "ticker").to_string(), Outcome { friday: price(a, "baseline")?, sunday: price(a, "prediction")?, monday: price(a, "open")? })))
        .collect()
}

// ---------------------------------------------------------------------------------------------
// State and document

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Ref {
    pub signature: String,
    pub hash: String,
    pub slot: u64,
    pub anchored_at: String,
    pub explorer: String,
    pub snapshot_file: String,
    pub snapshot_sha256: String,
}

/// A transaction that was sent and is waiting for its confirmation.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub kind: String,
    pub signature: String,
    pub sent_at_ms: i64,
    pub hash: String,
    pub memo: String,
    pub record: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeekState {
    /// First trading day after the weekend, `YYYY-MM-DD` in New York.
    pub week: String,
    pub last_trading_day: String,
    pub commit_at: String,
    pub cutoff: String,
    pub open_proxy_at: String,
    pub status: Status,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit: Option<Ref>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolve: Option<Ref>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending: Option<Pending>,
    /// Per-asset results once resolved.
    #[serde(default)]
    pub assets: Vec<Value>,
}

impl WeekState {
    pub fn new(week: &str, plan: &Plan) -> Self {
        Self {
            week: week.to_string(),
            last_trading_day: date_of(plan.friday_close),
            commit_at: ts(plan.commit_at),
            cutoff: ts(plan.cutoff),
            open_proxy_at: ts(plan.open_proxy),
            status: Status::Pending,
            reason: None,
            commit: None,
            resolve: None,
            pending: None,
            assets: vec![],
        }
    }
}

fn explorer(sig: &str) -> String {
    format!("https://explorer.solana.com/tx/{sig}?cluster=devnet")
}

fn methodology() -> Value {
    json!({
        "what": "Before the market opens on the first trading day after a weekend, the weekend-implied tokenized prices are committed to Solana devnet. After 10:00 ET the result is anchored too and names the commit.",
        "prediction": "Tokenized price (desk priceNow) of the last recorded snapshot captured at or before 09:25 ET, at most 10 minutes earlier.",
        "baseline": "The 'no move' forecast: the tokenized price recorded at or before the Friday 16:00 ET close (at most 10 minutes earlier). When no snapshot exists there, the desk's sessionClose of the prediction snapshot; each asset says which one it used (baselineSource).",
        "openProxy": "Tokenized price of the first snapshot captured at or after 10:00 ET (at most 5 minutes later). A proxy, not the official open: there is no equity feed.",
        "errors": "Same formulas as the backfill: impliedError = 100 x (prediction - open) / open; baselineError = 100 x (baseline - open) / open; direction hit when the predicted move and the actual move (both from the baseline) have the same sign.",
        "cutoff": "A commit that has not been sent by 09:30 ET is marked missed and is never sent late.",
        "verify": "docker compose run --rm --entrypoint oracle anchor verify recomputes every record from the chain; see data/README.md.",
        "caveat": "Tokenized prices, thin markets, a few assets and a few weeks: descriptive, not a guarantee.",
    })
}

pub fn scoreboard(weeks: &[WeekState]) -> Value {
    let resolved: Vec<&WeekState> = weeks.iter().filter(|w| w.status == Status::Resolved).collect();
    let all: Vec<(String, String, Outcome)> = resolved.iter().flat_map(|w| outcomes_of(&w.assets)).collect();
    let pooled: Vec<Outcome> = all.iter().map(|x| x.2).collect();
    let mut per: BTreeMap<String, (String, Vec<Outcome>)> = BTreeMap::new();
    for (id, ticker, o) in &all {
        per.entry(id.clone()).or_insert_with(|| (ticker.clone(), vec![])).1.push(*o);
    }
    let count = |s: Status| weeks.iter().filter(|w| w.status == s).count();
    json!({
        "weeks": {"total": weeks.len(), "resolved": count(Status::Resolved), "committed": count(Status::Committed), "missed": count(Status::Missed), "unresolved": count(Status::Unresolved), "pending": count(Status::Pending)},
        "summary": summarize(&pooled),
        "assets": per.into_iter().map(|(id, (ticker, v))| json!({"id": id, "ticker": ticker, "summary": summarize(&v)})).collect::<Vec<_>>(),
    })
}

pub fn document(weeks: &[WeekState], now: i64, payer: Option<&str>, simulated: bool) -> Value {
    let next = next_commit(now).map(|(date, p)| json!({"week": date, "commitAt": ts(p.commit_at), "cutoff": ts(p.cutoff), "resolveAfter": ts(p.open_proxy)}));
    json!({
        "schemaVersion": SCHEMA_VERSION,
        "cluster": "devnet",
        "simulated": simulated,
        "updatedAt": ts(now),
        "payer": payer,
        "methodology": methodology(),
        "next": next,
        "scoreboard": scoreboard(weeks),
        "weeks": weeks,
    })
}

pub fn load_weeks() -> Vec<WeekState> {
    let Ok(raw) = fs::read_to_string(data_dir().join(FILE_NAME)) else { return vec![] };
    serde_json::from_str::<Value>(&raw).ok().and_then(|v| serde_json::from_value(v.get("weeks")?.clone()).ok()).unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Sending

pub enum Sender {
    Live { kp: Keypair, rpc: Rpc },
    /// Simulation: nothing leaves this process and nothing is written.
    Dry,
}

impl Sender {
    async fn send(&self, memo: &str) -> Result<String, String> {
        match self {
            Sender::Live { kp, rpc } => {
                let tx = memo_transaction(kp, rpc.latest_blockhash().await?, memo);
                rpc.send(&tx).await
            }
            Sender::Dry => Ok(format!("SIMULATED-{}", &memo[memo.len().saturating_sub(16)..])),
        }
    }
    async fn confirm(&self, signature: &str) -> Result<u64, String> {
        match self {
            Sender::Live { rpc, .. } => rpc.confirm(signature, Duration::from_secs(20)).await,
            Sender::Dry => Ok(0),
        }
    }
    fn live(&self) -> bool {
        matches!(self, Sender::Live { .. })
    }
}

pub struct Oracle {
    pub weeks: Vec<WeekState>,
    pub anchors: Vec<Anchor>,
    pub sender: Sender,
    pub payer: Option<String>,
    last_error: Option<String>,
}

impl Oracle {
    pub fn new(sender: Sender, weeks: Vec<WeekState>, anchors: Vec<Anchor>, payer: Option<String>) -> Self {
        Self { weeks, anchors, sender, payer, last_error: None }
    }

    pub fn document(&self, now: i64) -> Value {
        document(&self.weeks, now, self.payer.as_deref(), !self.sender.live())
    }

    pub fn save(&self) -> io::Result<()> {
        if !self.sender.live() {
            return Ok(());
        }
        let body = serde_json::to_string_pretty(&self.document(Timestamp::now().as_millisecond())).map_err(io::Error::other)?;
        let path = data_dir().join(FILE_NAME);
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, format!("{body}\n"))?;
        fs::rename(tmp, path)
    }

    /// One pass over today's week and every week that still waits for something. Returns whether anything changed.
    pub async fn tick(&mut self, now: i64, snaps: &dyn Snaps) -> bool {
        let mut changed = false;
        if let Some((date, plan)) = plan_for_today(now) {
            if !self.weeks.iter().any(|w| w.week == date) {
                self.weeks.push(WeekState::new(&date, &plan));
                changed = true;
            }
        }
        for i in 0..self.weeks.len() {
            changed |= self.advance(i, now, snaps).await;
        }
        changed
    }

    pub async fn advance(&mut self, i: usize, now: i64, snaps: &dyn Snaps) -> bool {
        let Some(plan) = plan_for_date(&self.weeks[i].week, true) else { return false };
        let mut changed = false;
        if self.weeks[i].pending.is_some() {
            changed |= self.finalize(i, now).await;
            if self.weeks[i].pending.is_some() {
                return changed;
            }
        }
        match step(&plan, self.weeks[i].status, now) {
            Step::Idle | Step::Wait => {}
            Step::Missed => {
                let detail = self.last_error.take().map(|e| format!(" ({e})")).unwrap_or_default();
                let w = &mut self.weeks[i];
                w.status = Status::Missed;
                w.reason = Some(format!("No commit was sent before 09:30 ET{detail}. Never sent late."));
                changed = true;
            }
            Step::Commit => match self.commit(i, &plan, now, snaps).await {
                Ok(c) => changed |= c,
                Err(e) => {
                    eprintln!("commit {}: {e}", self.weeks[i].week);
                    self.last_error = Some(e);
                }
            },
            Step::Resolve => match self.resolve(i, &plan, now, snaps).await {
                Ok(c) => changed |= c,
                Err(e) => eprintln!("resolve {}: {e}", self.weeks[i].week),
            },
        }
        changed
    }

    async fn commit(&mut self, i: usize, plan: &Plan, now: i64, snaps: &dyn Snaps) -> Result<bool, String> {
        let pred = snaps.before(plan.commit_at, PREDICTION_LOOKBACK_MS).ok_or("no snapshot recorded in the 10 minutes before 09:25 ET")?;
        let friday = snaps.before(plan.friday_close, BASELINE_LOOKBACK_MS);
        let record = build_commit(plan, &pred, friday.as_ref())?;
        self.send(i, "commit", record, now).await
    }

    async fn resolve(&mut self, i: usize, plan: &Plan, now: i64, snaps: &dyn Snaps) -> Result<bool, String> {
        let Some(open) = snaps.after(plan.open_proxy, OPEN_LOOKAHEAD_MS) else {
            if now > plan.open_proxy + OPEN_LOOKAHEAD_MS {
                let w = &mut self.weeks[i];
                w.status = Status::Unresolved;
                w.reason = Some("No snapshot was recorded in the 5 minutes after 10:00 ET, so there is no open proxy.".into());
                return Ok(true);
            }
            return Ok(false);
        };
        let commit = self.weeks[i].commit.clone().ok_or("the week is committed but has no commit")?;
        let anchor = self.anchors.iter().find(|a| a.signature == commit.signature).ok_or("the commit anchor is not in anchors.json")?;
        let record = build_resolve(plan, &anchor.record, &commit.signature, &commit.hash, &open)?;
        self.send(i, "resolve", record, now).await
    }

    /// Hash, send, remember the signature at once, then wait for the confirmation.
    async fn send(&mut self, i: usize, kind: &str, record: Value, now: i64) -> Result<bool, String> {
        let hash = hash_value(&record);
        let memo = anchors::memo_for(&hash);
        if kind == "commit" {
            let cutoff = plan_for_date(&self.weeks[i].week, true).map_or(0, |p| p.cutoff);
            let clock = if self.sender.live() { Timestamp::now().as_millisecond() } else { now };
            if clock >= cutoff {
                return Err("the 09:30 ET cutoff has passed".into());
            }
        }
        let signature = self.sender.send(&memo).await?;
        self.weeks[i].pending = Some(Pending { kind: kind.into(), signature: signature.clone(), sent_at_ms: now, hash, memo, record });
        if let Err(e) = self.save() {
            eprintln!("could not write {FILE_NAME}: {e}");
        }
        println!("{kind} {} sent {signature}", self.weeks[i].week);
        self.finalize(i, now).await;
        Ok(true)
    }

    /// Confirms the pending transaction and records the anchor. Returns whether the week changed.
    async fn finalize(&mut self, i: usize, now: i64) -> bool {
        let Some(p) = self.weeks[i].pending.clone() else { return false };
        match self.sender.confirm(&p.signature).await {
            Ok(slot) => {
                let snap = &p.record["snapshot"];
                let anchor = Anchor {
                    signature: p.signature.clone(),
                    hash: p.hash.clone(),
                    memo: p.memo.clone(),
                    cluster: "devnet".into(),
                    kind: p.kind.clone(),
                    snapshot_file: text(snap, "file").into(),
                    snapshot_sha256: text(snap, "sha256").into(),
                    captured_at: text(snap, "capturedAt").into(),
                    anchored_at: ts(now),
                    slot,
                    record: p.record.clone(),
                };
                if self.sender.live() {
                    if let Err(e) = anchors::append(anchor.clone()) {
                        eprintln!("could not write anchors.json: {e}");
                    }
                }
                let r = Ref {
                    signature: p.signature.clone(),
                    hash: p.hash.clone(),
                    slot,
                    anchored_at: anchor.anchored_at.clone(),
                    explorer: explorer(&p.signature),
                    snapshot_file: anchor.snapshot_file.clone(),
                    snapshot_sha256: anchor.snapshot_sha256.clone(),
                };
                self.anchors.push(anchor);
                let w = &mut self.weeks[i];
                w.pending = None;
                if p.kind == "commit" {
                    w.commit = Some(r);
                    w.status = Status::Committed;
                } else {
                    w.resolve = Some(r);
                    w.status = Status::Resolved;
                    w.assets = p.record["assets"].as_array().cloned().unwrap_or_default();
                }
                println!("{} {} confirmed in slot {slot}", p.kind, self.weeks[i].week);
                true
            }
            Err(e) => {
                eprintln!("{} {}: {e}", p.kind, self.weeks[i].week);
                if now - p.sent_at_ms > PENDING_GIVE_UP_MS {
                    self.weeks[i].pending = None;
                    return true;
                }
                false
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Verification

/// What the chain says about one transaction.
pub struct Chain {
    pub memo: Option<String>,
    pub block_time_ms: Option<i64>,
}

impl Chain {
    pub fn of(tx: &Value) -> Chain {
        Chain { memo: memo_of(tx), block_time_ms: tx.get("blockTime").and_then(Value::as_i64).map(|s| s * 1000) }
    }
}

fn week_time(a: &Anchor, k: &str) -> Option<i64> {
    parse_ms(text(&a.record["week"], k))
}

/// Everything that can be recomputed about one anchor. Empty means it holds.
pub fn verify_anchor(a: &Anchor, chain: &Chain) -> Vec<String> {
    let mut bad = Vec::new();
    let v = anchors::verify(a);
    if !v.hash_matches {
        bad.push("the record does not hash to the stored hash".to_string());
    }
    if v.snapshot_matches == Some(false) {
        bad.push("the snapshot file does not match its sha256".to_string());
    }
    if chain.memo.as_deref() != Some(a.memo.as_str()) {
        bad.push("the memo on chain is not the memo of this record".to_string());
    }
    let captured = parse_ms(text(&a.record["snapshot"], "capturedAt"));
    match a.kind.as_str() {
        "commit" => {
            if captured.zip(week_time(a, "commitAt")).is_none_or(|(c, t)| c > t) {
                bad.push("the snapshot was captured after 09:25 ET".to_string());
            }
            if chain.block_time_ms.zip(week_time(a, "cutoff")).is_none_or(|(b, c)| b >= c) {
                bad.push("the commit is not on chain before 09:30 ET".to_string());
            }
        }
        "resolve" => {
            if captured.zip(week_time(a, "openProxyAt")).is_none_or(|(c, t)| c < t) {
                bad.push("the snapshot was captured before 10:00 ET".to_string());
            }
            if chain.block_time_ms.zip(week_time(a, "openProxyAt")).is_none_or(|(b, t)| b < t) {
                bad.push("the resolve is not on chain after 10:00 ET".to_string());
            }
        }
        other => bad.push(format!("unexpected kind {other}")),
    }
    bad
}

/// A resolve against its commit: it names this commit, repeats its prices and its errors recompute.
pub fn verify_pair(commit: &Anchor, resolve: &Anchor) -> Vec<String> {
    let mut bad = Vec::new();
    let named = &resolve.record["commit"];
    if text(named, "hash") != commit.hash || text(named, "signature") != commit.signature {
        bad.push("the resolve does not point to this commit".to_string());
    }
    if resolve.record["week"] != commit.record["week"] {
        bad.push("the resolve is for another week".to_string());
    }
    let opens: BTreeMap<String, f64> =
        resolve.record["assets"].as_array().map(Vec::as_slice).unwrap_or(&[]).iter().filter_map(|a| Some((text(a, "id").to_string(), price(a, "open")?))).collect();
    let expected = resolve_assets(&commit.record, &|id| opens.get(id).copied());
    if json!(expected) != resolve.record["assets"] {
        bad.push("the resolve prices or errors do not match the commit".to_string());
    }
    bad
}

// ---------------------------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;
    use crate::canon::{canonical_string, sha256_hex};

    const MIN: i64 = 60_000;

    fn et(y: i32, m: u32, d: u32, h: i64, mi: i64) -> i64 {
        et_instant(y, m, d, h, mi)
    }

    fn desk(prices: &[(&str, f64, f64)]) -> Value {
        json!({"assets": prices.iter().map(|(id, now, close)| json!({"id": id, "ticker": id.to_uppercase(), "priceNow": now, "sessionClose": close})).collect::<Vec<_>>()})
    }

    struct Mem(Vec<(i64, Value)>);

    fn snap(at: i64, d: &Value) -> SnapRef {
        SnapRef { file: format!("data/test/{at}.json"), captured_at_ms: at, desk: d.clone(), sha256: sha256_hex(d.to_string().as_bytes()), insights: vec![] }
    }

    impl Snaps for Mem {
        fn before(&self, target: i64, max_ms: i64) -> Option<SnapRef> {
            self.0.iter().filter(|(t, _)| *t <= target && *t >= target - max_ms).max_by_key(|(t, _)| *t).map(|(t, d)| snap(*t, d))
        }
        fn after(&self, target: i64, max_ms: i64) -> Option<SnapRef> {
            self.0.iter().filter(|(t, _)| *t >= target && *t <= target + max_ms).min_by_key(|(t, _)| *t).map(|(t, d)| snap(*t, d))
        }
    }

    fn plan_dec7() -> Plan {
        plan_for_day(2026, 12, 7, false).unwrap()
    }

    fn week_snaps() -> Mem {
        let p = plan_dec7();
        Mem(vec![
            (p.friday_close - 2 * MIN, desk(&[("gold", 100.0, 100.0), ("nvda", 200.0, 200.0)])),
            (p.commit_at - 30_000, desk(&[("gold", 102.0, 99.0), ("nvda", 190.0, 198.0)])),
            (p.commit_at + 20_000, desk(&[("gold", 150.0, 99.0), ("nvda", 150.0, 198.0)])),
            (p.open_proxy + 20_000, desk(&[("gold", 103.0, 99.0), ("nvda", 200.0, 198.0)])),
        ])
    }

    fn dry() -> Oracle {
        Oracle::new(Sender::Dry, vec![], vec![], None)
    }

    #[test]
    fn plan_instants_follow_new_york_time_and_dst() {
        let p = plan_dec7();
        assert_eq!(ts(p.commit_at), "2026-12-07T14:25:00.000Z");
        assert_eq!(ts(p.cutoff), "2026-12-07T14:30:00.000Z");
        assert_eq!(ts(p.open_proxy), "2026-12-07T15:00:00.000Z");
        assert_eq!(ts(p.friday_close), "2026-12-04T21:00:00.000Z");
        // 2026-03-08 moves to EDT: Friday close is still EST, Monday is EDT.
        let d = plan_for_day(2026, 3, 9, false).unwrap();
        assert_eq!(ts(d.friday_close), "2026-03-06T21:00:00.000Z");
        assert_eq!(ts(d.commit_at), "2026-03-09T13:25:00.000Z");
        assert_eq!(ts(d.open_proxy), "2026-03-09T14:00:00.000Z");
    }

    #[test]
    fn a_monday_holiday_moves_everything_to_tuesday() {
        assert!(plan_for_today(et(2026, 1, 19, 9, 0)).is_none());
        let (date, p) = plan_for_today(et(2026, 1, 20, 8, 0)).unwrap();
        assert_eq!(date, "2026-01-20");
        assert_eq!(date_of(p.friday_close), "2026-01-16");
        assert_eq!(ts(p.commit_at), "2026-01-20T14:25:00.000Z");
        let (next, _) = next_commit(et(2026, 1, 16, 18, 0)).unwrap();
        assert_eq!(next, "2026-01-20");
        // Friday after Thanksgiving and a normal midweek day are not weekend openings.
        assert!(plan_for_today(et(2026, 11, 27, 9, 0)).is_none());
        assert!(plan_for_today(et(2026, 12, 3, 9, 0)).is_none());
    }

    #[test]
    fn the_next_commit_is_the_first_one_after_now() {
        let (date, p) = next_commit(et(2026, 12, 3, 9, 51)).unwrap();
        assert_eq!(date, "2026-12-07");
        assert_eq!(ts(p.commit_at), "2026-12-07T14:25:00.000Z");
        assert_eq!(next_commit(et(2026, 12, 7, 9, 24)).unwrap().0, "2026-12-07");
        assert_eq!(next_commit(et(2026, 12, 7, 9, 26)).unwrap().0, "2026-12-14");
    }

    #[test]
    fn the_cutoff_decides_between_commit_and_missed() {
        let p = plan_dec7();
        assert_eq!(step(&p, Status::Pending, p.commit_at - 1), Step::Wait);
        assert_eq!(step(&p, Status::Pending, p.commit_at), Step::Commit);
        assert_eq!(step(&p, Status::Pending, p.cutoff - 1), Step::Commit);
        assert_eq!(step(&p, Status::Pending, p.cutoff), Step::Missed);
        assert_eq!(step(&p, Status::Committed, p.open_proxy - 1), Step::Wait);
        assert_eq!(step(&p, Status::Committed, p.open_proxy), Step::Resolve);
        for s in [Status::Resolved, Status::Missed, Status::Unresolved] {
            assert_eq!(step(&p, s, p.open_proxy), Step::Idle);
        }
    }

    #[test]
    fn the_commit_record_is_deterministic_and_uses_only_data_up_to_09_25() {
        let p = plan_dec7();
        let s = week_snaps();
        let pred = s.before(p.commit_at, PREDICTION_LOOKBACK_MS).unwrap();
        assert_eq!(pred.captured_at_ms, p.commit_at - 30_000);
        let fri = s.before(p.friday_close, BASELINE_LOOKBACK_MS);
        let a = build_commit(&p, &pred, fri.as_ref()).unwrap();
        let b = build_commit(&p, &pred, fri.as_ref()).unwrap();
        assert_eq!(a, b);
        assert_eq!(hash_value(&a), hash_value(&b));
        assert_eq!(anchors::memo_for(&hash_value(&a)), format!("247macro:v1:{}", hash_value(&a)));
        assert_eq!(a["assets"][0]["prediction"], 102.0);
        assert_eq!(a["assets"][0]["baseline"], 100.0);
        assert_eq!(a["assets"][0]["baselineSource"], "snapshot");
        // A different prediction is a different hash.
        let other = snap(pred.captured_at_ms, &desk(&[("gold", 102.5, 99.0), ("nvda", 190.0, 198.0)]));
        assert_ne!(hash_value(&build_commit(&p, &other, fri.as_ref()).unwrap()), hash_value(&a));
        assert_eq!(hash_value(&a).len(), 64);
        assert_eq!(hash_value(&a), sha256_hex(canonical_string(&a).as_bytes()));
    }

    #[test]
    fn the_baseline_falls_back_to_the_session_close_and_never_to_the_live_price() {
        let p = plan_dec7();
        let d = desk(&[("gold", 102.0, 99.0), ("same", 50.0, 50.0)]);
        let rec = build_commit(&p, &snap(p.commit_at - 1000, &d), None).unwrap();
        assert_eq!(rec["assets"][0]["baseline"], 99.0);
        assert_eq!(rec["assets"][0]["baselineSource"], "desk.sessionClose");
        assert_eq!(rec["assets"][1]["status"], "skipped");
        assert!(build_commit(&p, &snap(1, &desk(&[("same", 50.0, 50.0)])), None).is_err());
    }

    #[tokio::test]
    async fn commit_then_resolve_with_the_same_formulas_as_the_backfill() {
        let p = plan_dec7();
        let s = week_snaps();
        let mut o = dry();
        o.tick(p.commit_at - 1000, &s).await;
        assert_eq!(o.weeks[0].status, Status::Pending);
        assert!(o.anchors.is_empty());
        assert!(o.tick(p.commit_at + 5_000, &s).await);
        assert_eq!(o.weeks[0].status, Status::Committed);
        let c = o.weeks[0].commit.clone().unwrap();
        assert!(c.signature.starts_with("SIMULATED-"));
        // Later ticks never commit twice.
        o.tick(p.commit_at + 6 * MIN, &s).await;
        assert_eq!(o.anchors.len(), 1);
        assert_eq!(o.weeks[0].status, Status::Committed);
        // Not before 10:00 ET.
        assert!(!o.tick(p.open_proxy - 1000, &s).await);
        assert!(o.tick(p.open_proxy + 30_000, &s).await);
        let w = &o.weeks[0];
        assert_eq!(w.status, Status::Resolved);
        let r = w.resolve.clone().unwrap();
        assert_ne!(r.hash, c.hash);
        let resolve = &o.anchors[1];
        assert_eq!(resolve.kind, "resolve");
        assert_eq!(resolve.record["commit"], json!({"signature": c.signature, "hash": c.hash}));
        // gold: baseline 100, prediction 102, open 103
        let gold = &w.assets[0];
        let near = |v: &Value, x: f64| assert!((v.as_f64().unwrap() - x).abs() < 1e-9, "{v} vs {x}");
        near(&gold["impliedErrorPct"], 100.0 * (102.0 - 103.0) / 103.0);
        near(&gold["baselineErrorPct"], 100.0 * (100.0 - 103.0) / 103.0);
        assert_eq!(gold["directionHit"], true);
        assert_eq!(gold["impliedBeatsBaseline"], true);
        // nvda: baseline 200, prediction 190, open 200 -> the baseline was exact
        let nvda = &w.assets[1];
        assert_eq!(nvda["impliedBeatsBaseline"], false);
        assert_eq!(nvda["directionHit"], Value::Null);
        // The pair verifies and the scoreboard counts it.
        assert!(verify_pair(&o.anchors[0], &o.anchors[1]).is_empty());
        let sb = scoreboard(&o.weeks);
        assert_eq!(sb["weeks"]["resolved"], 1);
        assert_eq!(sb["summary"]["weekends"], 2);
        assert_eq!(sb["summary"]["impliedBeatsBaseline"], 1);
    }

    #[tokio::test]
    async fn a_commit_after_09_30_is_missed_and_never_sent() {
        let p = plan_dec7();
        let s = week_snaps();
        let mut o = dry();
        o.tick(p.cutoff, &s).await;
        assert_eq!(o.weeks[0].status, Status::Missed);
        assert!(o.weeks[0].reason.as_deref().unwrap().contains("Never sent late"));
        o.tick(p.open_proxy + MIN, &s).await;
        assert!(o.anchors.is_empty());
        assert_eq!(o.weeks[0].status, Status::Missed);
        assert_eq!(scoreboard(&o.weeks)["weeks"]["missed"], 1);
    }

    #[tokio::test]
    async fn without_data_before_09_30_the_week_is_missed_with_the_reason() {
        let p = plan_dec7();
        let mut o = dry();
        let empty = Mem(vec![]);
        o.tick(p.commit_at + 10_000, &empty).await;
        assert_eq!(o.weeks[0].status, Status::Pending);
        o.tick(p.cutoff + 1000, &empty).await;
        assert_eq!(o.weeks[0].status, Status::Missed);
        assert!(o.weeks[0].reason.as_deref().unwrap().contains("no snapshot recorded"));
    }

    #[tokio::test]
    async fn no_snapshot_after_10_00_leaves_the_week_unresolved() {
        let p = plan_dec7();
        let mut s = week_snaps();
        s.0.pop();
        let mut o = dry();
        o.tick(p.commit_at + 5_000, &s).await;
        o.tick(p.open_proxy + 2 * MIN, &s).await;
        assert_eq!(o.weeks[0].status, Status::Committed);
        o.tick(p.open_proxy + OPEN_LOOKAHEAD_MS + MIN, &s).await;
        assert_eq!(o.weeks[0].status, Status::Unresolved);
    }

    #[tokio::test]
    async fn verification_detects_tampering_and_a_wrong_commit() {
        let p = plan_dec7();
        let s = week_snaps();
        let mut o = dry();
        o.tick(p.commit_at + 5_000, &s).await;
        o.tick(p.open_proxy + 30_000, &s).await;
        let (commit, resolve) = (o.anchors[0].clone(), o.anchors[1].clone());
        let chain_ok = |a: &Anchor, at: i64| Chain { memo: Some(a.memo.clone()), block_time_ms: Some(at) };
        assert!(verify_anchor(&commit, &chain_ok(&commit, p.commit_at + 8_000)).is_empty());
        assert!(verify_anchor(&resolve, &chain_ok(&resolve, p.open_proxy + 40_000)).is_empty());
        // On chain after the cutoff, or with another memo.
        assert!(!verify_anchor(&commit, &chain_ok(&commit, p.cutoff + 1)).is_empty());
        assert!(!verify_anchor(&commit, &Chain { memo: Some("247macro:v1:00".into()), block_time_ms: Some(p.commit_at) }).is_empty());
        // A changed prediction no longer hashes to the stored hash.
        let mut forged = commit.clone();
        forged.record["assets"][0]["prediction"] = json!(103.0);
        assert!(!verify_anchor(&forged, &chain_ok(&forged, p.commit_at)).is_empty());
        // A resolve whose error was edited and re-hashed is caught by the recomputation.
        let mut edited = resolve.clone();
        edited.record["assets"][0]["impliedErrorPct"] = json!(0.0);
        edited.hash = hash_value(&edited.record);
        edited.memo = anchors::memo_for(&edited.hash);
        assert!(verify_anchor(&edited, &chain_ok(&edited, p.open_proxy + 40_000)).is_empty());
        assert!(!verify_pair(&commit, &edited).is_empty());
        // A resolve that points to another commit.
        let mut other = commit.clone();
        other.hash = "0".repeat(64);
        assert!(!verify_pair(&other, &resolve).is_empty());
    }

    #[test]
    fn the_state_file_round_trips() {
        let mut w = WeekState::new("2026-12-07", &plan_dec7());
        w.status = Status::Missed;
        w.reason = Some("x".into());
        let back: WeekState = serde_json::from_value(serde_json::to_value(&w).unwrap()).unwrap();
        assert_eq!(back, w);
        let doc = document(&[w], et(2026, 12, 3, 9, 51), None, false);
        assert_eq!(doc["next"]["commitAt"], "2026-12-07T14:25:00.000Z");
        assert_eq!(doc["cluster"], "devnet");
    }
}
