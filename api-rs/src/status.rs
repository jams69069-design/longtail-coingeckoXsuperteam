//! `data/status.json`: the recorder's own health, written atomically after every attempt and
//! served read-only at `GET /api/status`. Only these fields are ever written or served, and
//! the error text goes through `sanitize_error` so no URL (which could carry a key) is kept.
use std::{fs, io, path::Path};

use serde_json::{json, Map, Value};

use crate::cg::sanitize_error;

pub const FILE_NAME: &str = "status.json";

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Status {
    pub last_ok_at: Option<String>,
    pub last_ok_file: Option<String>,
    pub last_error_at: Option<String>,
    pub last_error: Option<String>,
    pub consecutive_failures: u64,
    pub cadence: Value,
}

impl Status {
    /// Starts from the previous file (so a restart keeps `lastOk*`), or empty.
    pub fn load(dir: &Path) -> Status {
        let Some(v) = read_public(dir) else { return Status::default() };
        let text = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        Status {
            last_ok_at: text("lastOkAt"),
            last_ok_file: text("lastOkFile"),
            last_error_at: text("lastErrorAt"),
            last_error: text("lastError"),
            consecutive_failures: v.get("consecutiveFailures").and_then(Value::as_u64).unwrap_or(0),
            cadence: v.get("cadence").cloned().unwrap_or(Value::Null),
        }
    }

    pub fn record_ok(&mut self, at: &str, file: &str, cadence: Value) {
        self.last_ok_at = Some(at.to_string());
        self.last_ok_file = Some(file.to_string());
        self.consecutive_failures = 0;
        self.cadence = cadence;
    }

    pub fn record_error(&mut self, at: &str, error: &str, key: Option<&str>, cadence: Value) {
        self.last_error_at = Some(at.to_string());
        self.last_error = Some(sanitize_error(error, key));
        self.consecutive_failures += 1;
        self.cadence = cadence;
    }

    pub fn to_json(&self) -> Value {
        json!({
            "lastOkAt": self.last_ok_at,
            "lastOkFile": self.last_ok_file,
            "lastErrorAt": self.last_error_at,
            "lastError": self.last_error,
            "consecutiveFailures": self.consecutive_failures,
            "cadence": self.cadence,
        })
    }

    /// Temp file in the same directory, then rename: a reader never sees half a file.
    pub fn write(&self, dir: &Path) -> io::Result<()> {
        fs::create_dir_all(dir)?;
        let mut bytes = serde_json::to_vec_pretty(&self.to_json()).map_err(io::Error::other)?;
        bytes.push(b'\n');
        let tmp = dir.join(format!("{FILE_NAME}.tmp"));
        fs::write(&tmp, &bytes)?;
        fs::rename(&tmp, dir.join(FILE_NAME))
    }
}

const FIELDS: [&str; 6] = ["lastOkAt", "lastOkFile", "lastErrorAt", "lastError", "consecutiveFailures", "cadence"];

/// The file's documented fields and nothing else (the API serves this). `None` if missing or not JSON.
pub fn read_public(dir: &Path) -> Option<Value> {
    let raw = fs::read(dir.join(FILE_NAME)).ok()?;
    let parsed: Value = serde_json::from_slice(&raw).ok()?;
    let object = parsed.as_object()?;
    let mut out = Map::new();
    for key in FIELDS {
        let mut value = object.get(key).cloned().unwrap_or(Value::Null);
        if key == "lastError" {
            if let Some(text) = value.as_str() {
                value = Value::String(sanitize_error(text, None));
            }
        }
        out.insert(key.to_string(), value);
    }
    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("longtail-status-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn cad() -> Value {
        json!({"mode": "slow", "window": null, "intervalSecs": 900})
    }

    #[test]
    fn an_ok_attempt_sets_the_file_and_resets_the_failure_count() {
        let mut s = Status::default();
        s.record_error("2026-12-04T20:00:00.000Z", "boom", None, cad());
        s.record_error("2026-12-04T20:01:00.000Z", "boom", None, cad());
        assert_eq!(s.consecutive_failures, 2);
        s.record_ok("2026-12-04T20:02:00.000Z", "data/2026-12-04/x.json", cad());
        assert_eq!(s.consecutive_failures, 0);
        assert_eq!(s.last_ok_file.as_deref(), Some("data/2026-12-04/x.json"));
        // The last error stays as history.
        assert_eq!(s.last_error_at.as_deref(), Some("2026-12-04T20:01:00.000Z"));
    }

    #[test]
    fn a_failure_keeps_the_last_ok_and_counts_up() {
        let mut s = Status::default();
        s.record_ok("2026-12-04T20:00:00.000Z", "data/a.json", cad());
        s.record_error("2026-12-04T20:01:00.000Z", "CoinGecko respondió 500", None, cad());
        assert_eq!(s.last_ok_at.as_deref(), Some("2026-12-04T20:00:00.000Z"));
        assert_eq!(s.consecutive_failures, 1);
    }

    #[test]
    fn errors_never_keep_urls_or_the_key() {
        let mut s = Status::default();
        s.record_error("t", "failed https://pro-api.coingecko.com/api/v3/x?x_cg_pro_api_key=SECRETKEY123 and SECRETKEY123", Some("SECRETKEY123"), cad());
        let e = s.last_error.unwrap();
        assert!(!e.contains("SECRETKEY123") && !e.contains("https://"), "{e}");
    }

    #[test]
    fn write_is_atomic_and_round_trips() {
        let dir = temp("rt");
        let mut s = Status::default();
        s.record_ok("2026-12-04T20:00:00.000Z", "data/2026-12-04/x.json", cad());
        s.write(&dir).unwrap();
        let names: Vec<_> = fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        assert_eq!(names, [FILE_NAME]); // no leftover temp file
        assert_eq!(Status::load(&dir), s);
        let served = read_public(&dir).unwrap();
        assert_eq!(served["lastOkFile"], "data/2026-12-04/x.json");
        assert_eq!(served["consecutiveFailures"], 0);
        assert_eq!(served["lastError"], Value::Null);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_served_view_has_only_the_documented_fields_and_scrubs_urls() {
        let dir = temp("pub");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join(FILE_NAME),
            r#"{"lastOkAt":"a","lastOkFile":"b","lastErrorAt":"c","lastError":"x https://h/p?key=K y","consecutiveFailures":3,"cadence":{"mode":"fast"},"secret":"nope"}"#,
        )
        .unwrap();
        let served = read_public(&dir).unwrap();
        let keys: Vec<&str> = served.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(keys, FIELDS);
        assert_eq!(served["lastError"], "x [url] y");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_or_broken_files_give_nothing() {
        let dir = temp("none");
        assert!(read_public(&dir).is_none());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE_NAME), "not json").unwrap();
        assert!(read_public(&dir).is_none());
        assert_eq!(Status::load(&dir), Status::default());
        let _ = fs::remove_dir_all(&dir);
    }
}
