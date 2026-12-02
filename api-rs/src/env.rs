//! Environment lookup. The process environment wins; `.env` and `.env.local`
//! (in the working directory or its parent) fill in the rest. Nothing here
//! ever prints a value.
use std::{collections::HashMap, fs, path::Path, sync::OnceLock};

static FILES: OnceLock<HashMap<String, String>> = OnceLock::new();

fn read_file(path: &Path, into: &mut HashMap<String, String>) {
    let Ok(text) = fs::read_to_string(path) else { return };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some(eq) = line.find('=') else { continue };
        if eq < 1 {
            continue;
        }
        let key = line[..eq].trim().to_string();
        let raw = line[eq + 1..].trim();
        let raw = raw.strip_prefix(['"', '\'']).unwrap_or(raw);
        let raw = raw.strip_suffix(['"', '\'']).unwrap_or(raw);
        into.entry(key).or_insert_with(|| raw.to_string());
    }
}

fn files() -> &'static HashMap<String, String> {
    FILES.get_or_init(|| {
        let mut map = HashMap::new();
        for dir in [".", ".."] {
            read_file(&Path::new(dir).join(".env"), &mut map);
            read_file(&Path::new(dir).join(".env.local"), &mut map);
        }
        map
    })
}

pub fn var(key: &str) -> Option<String> {
    match std::env::var(key) {
        Ok(v) if !v.is_empty() => Some(v),
        _ => files().get(key).filter(|v| !v.is_empty()).cloned(),
    }
}

/// `demo` or `pro`. Anything but `demo` is `pro`.
pub fn plan_is_demo() -> bool {
    var("COINGECKO_API_PLAN").as_deref() == Some("demo")
}

pub fn api_key() -> Option<String> {
    var("COINGECKO_API_KEY").map(|k| k.trim().to_string()).filter(|k| !k.is_empty())
}
