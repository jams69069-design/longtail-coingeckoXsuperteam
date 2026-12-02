//! Anchors: a sha256 of the canonical record (bulletin + snapshot hash) written
//! to Solana DEVNET with the Memo program, and the file that remembers them.
use std::{fs, io};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    bulletin::SnapRef,
    canon::{hash_value, sha256_hex},
    snapshots::data_dir,
};

pub const TAG: &str = "247macro";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Anchor {
    pub signature: String,
    pub hash: String,
    pub memo: String,
    pub cluster: String,
    pub kind: String,
    pub snapshot_file: String,
    pub snapshot_sha256: String,
    pub captured_at: String,
    pub anchored_at: String,
    pub slot: u64,
    /// The exact object whose canonical JSON was hashed.
    pub record: Value,
}

pub fn memo_for(hash: &str) -> String {
    format!("{TAG}:v1:{hash}")
}

pub fn build_record(kind: &str, snap: &SnapRef, captured_at: &str, bulletin: Value) -> Value {
    json!({
        "v": 1,
        "tag": TAG,
        "kind": kind,
        "capturedAt": captured_at,
        "snapshot": {"file": snap.file, "sha256": snap.sha256},
        "bulletin": bulletin,
    })
}

fn path() -> std::path::PathBuf {
    data_dir().join("anchors.json")
}

pub fn load() -> Vec<Anchor> {
    let Ok(text) = fs::read_to_string(path()) else { return vec![] };
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| serde_json::from_value(v.get("anchors")?.clone()).ok())
        .unwrap_or_default()
}

pub fn append(anchor: Anchor) -> io::Result<()> {
    let mut all = load();
    all.push(anchor);
    let text = serde_json::to_string_pretty(&json!({ "anchors": all })).map_err(io::Error::other)?;
    let tmp = path().with_extension("json.tmp");
    fs::write(&tmp, format!("{text}\n"))?;
    fs::rename(tmp, path())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Verification {
    /// sha256(canonical(record)) equals the stored hash, and the memo is the tag plus that hash.
    pub hash_matches: bool,
    /// `None` when the snapshot file is not on this machine.
    pub snapshot_matches: Option<bool>,
}

pub fn verify(anchor: &Anchor) -> Verification {
    let hash_matches = hash_value(&anchor.record) == anchor.hash && memo_for(&anchor.hash) == anchor.memo;
    let snapshot_matches = anchor
        .snapshot_file
        .strip_prefix("data/")
        .and_then(|rel| fs::read(data_dir().join(rel)).ok())
        .map(|bytes| sha256_hex(&bytes) == anchor.snapshot_sha256 && anchor.record["snapshot"]["sha256"] == json!(anchor.snapshot_sha256));
    Verification { hash_matches, snapshot_matches }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Anchor {
        let record = json!({"v": 1, "tag": TAG, "bulletin": {"text": "hola", "gap": 1.5}});
        let hash = hash_value(&record);
        Anchor {
            signature: "sig".into(),
            memo: memo_for(&hash),
            hash,
            cluster: "devnet".into(),
            kind: "live".into(),
            snapshot_file: "data/nope/none.json".into(),
            snapshot_sha256: String::new(),
            captured_at: String::new(),
            anchored_at: String::new(),
            slot: 1,
            record,
        }
    }

    #[test]
    fn an_untouched_record_verifies_and_a_changed_one_does_not() {
        let mut a = sample();
        assert_eq!(verify(&a), Verification { hash_matches: true, snapshot_matches: None });
        a.record["bulletin"]["gap"] = json!(1.6);
        assert!(!verify(&a).hash_matches);
    }

    #[test]
    fn a_memo_that_does_not_carry_the_hash_fails() {
        let mut a = sample();
        a.memo = memo_for("00");
        assert!(!verify(&a).hash_matches);
    }
}
