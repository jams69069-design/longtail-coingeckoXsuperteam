//! Snapshot files, schema v1. See `data/README.md` for the documented shape.
use std::{fs, io, path::PathBuf};

use jiff::Timestamp;
use serde::Serialize;

use crate::{cg::Endpoint, desk::Desk, env};

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub schema_version: u32,
    pub captured_at: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub endpoints: Vec<Endpoint>,
    pub desk: Option<Desk>,
}

pub fn data_dir() -> PathBuf {
    PathBuf::from(env::var("DATA_DIR").unwrap_or_else(|| "data".to_string()))
}

/// `Date.prototype.toISOString`: UTC with exactly three fractional digits.
pub fn iso(time: Timestamp) -> String {
    time.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn file_name(captured_at: Timestamp) -> String {
    format!("{}.json", iso(captured_at).replace(':', "-"))
}

pub struct Written {
    pub relative: String,
}

/// Writes `data/YYYY-MM-DD/<ISO-with-dashes>.json` atomically (temp file + rename).
pub fn write_snapshot(doc: &Document, captured_at: Timestamp) -> io::Result<Written> {
    let day = iso(captured_at)[..10].to_string();
    let dir = data_dir().join(&day);
    fs::create_dir_all(&dir)?;
    let name = file_name(captured_at);
    let mut bytes = serde_json::to_vec(doc).map_err(io::Error::other)?;
    bytes.push(b'\n');
    let tmp = dir.join(format!("{name}.tmp"));
    fs::write(&tmp, &bytes)?;
    fs::rename(&tmp, dir.join(&name))?;
    Ok(Written { relative: format!("data/{day}/{name}") })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub captured_at: String,
    pub path: String,
    pub bytes: u64,
}

fn captured_at_from_name(name: &str) -> String {
    let stem = name.strip_suffix(".json").unwrap_or(name);
    let b = stem.as_bytes();
    // YYYY-MM-DDTHH-MM-SS.mmmZ
    if b.len() == 24 && b[10] == b'T' && b[13] == b'-' && b[16] == b'-' && b[19] == b'.' && b[23] == b'Z' {
        let mut out = stem.to_string();
        out.replace_range(13..14, ":");
        out.replace_range(16..17, ":");
        return out;
    }
    stem.to_string()
}

fn is_day(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

pub fn list_snapshots() -> Vec<SnapshotInfo> {
    let root = data_dir();
    let Ok(days) = fs::read_dir(&root) else { return vec![] };
    let mut days: Vec<String> = days.filter_map(|e| e.ok()).filter_map(|e| e.file_name().into_string().ok()).collect();
    days.sort();
    let mut out = Vec::new();
    for day in days {
        if day != "sample" && !is_day(&day) {
            continue;
        }
        let dir = root.join(&day);
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        let mut names: Vec<String> = entries.filter_map(|e| e.ok()).filter_map(|e| e.file_name().into_string().ok()).collect();
        names.sort();
        for name in names {
            if !name.ends_with(".json") {
                continue;
            }
            let Ok(meta) = fs::metadata(dir.join(&name)) else { continue };
            if !meta.is_file() {
                continue;
            }
            out.push(SnapshotInfo { captured_at: captured_at_from_name(&name), path: format!("data/{day}/{name}"), bytes: meta.len() });
        }
    }
    out
}
