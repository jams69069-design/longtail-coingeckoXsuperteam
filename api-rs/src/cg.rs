//! CoinGecko client with an in-memory TTL cache, endpoint capture for the
//! recorder, and a replay mode that serves recorded responses for parity tests.
//! The API key lives only here, read from the environment, and is never logged,
//! returned or recorded.
use std::{
    collections::HashMap,
    fmt,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use jiff::Timestamp;
use serde::Serialize;
use serde_json::Value;

use crate::{env, snapshots::iso};

#[derive(Debug, Clone)]
pub struct CgError {
    pub status: Option<u16>,
    pub message: String,
    pub missing_key: bool,
}

impl CgError {
    pub fn new(status: Option<u16>, message: impl Into<String>) -> Self {
        Self { status, message: message.into(), missing_key: false }
    }
}

impl fmt::Display for CgError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for CgError {}

/// One recorded call, in the shape snapshots store under `endpoints[]`.
#[derive(Serialize, Debug, Clone)]
pub struct Endpoint {
    pub path: String,
    pub ok: bool,
    pub cached: bool,
    pub at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<Arc<Value>>,
}

enum Mode {
    Live { http: reqwest::Client, key: Option<String>, header: &'static str },
    Replay { responses: HashMap<String, Result<Arc<Value>, CgError>>, now_ms: i64 },
}

pub struct Cg {
    origin: String,
    mode: Mode,
    cache: Mutex<HashMap<String, (Instant, Arc<Value>)>>,
    capture: Mutex<Option<Vec<Endpoint>>>,
    /// Upper bound (ms) for any cache TTL of 15 minutes or less; 0 = no cap. The recorder sets it in its 1-minute windows.
    ttl_cap_ms: AtomicU64,
}

fn now_iso() -> String {
    iso(Timestamp::now())
}

/// Strip URLs (they may carry a query key) and the API key itself from an error string.
pub fn sanitize_error(text: &str, key: Option<&str>) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        let is_https = bytes[i..].len() >= 8 && bytes[i..i + 8].eq_ignore_ascii_case(b"https://");
        let is_http = !is_https && bytes[i..].len() >= 7 && bytes[i..i + 7].eq_ignore_ascii_case(b"http://");
        if is_https || is_http {
            out.extend_from_slice(b"[url]");
            i += if is_https { 8 } else { 7 };
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() && !b"\"'>) ]".contains(&bytes[i]) {
                i += 1;
            }
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    let mut out = String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(&e.into_bytes()).into_owned());
    if let Some(k) = key
        && !k.is_empty()
    {
        out = out.replace(k, "[redacted]");
    }
    out
}


impl Cg {
    pub fn origin_for_plan(demo: bool) -> &'static str {
        if demo { "https://api.coingecko.com/api/v3" } else { "https://pro-api.coingecko.com/api/v3" }
    }

    /// Live client. The key is read from the environment; if it is missing the
    /// client still builds and every uncached call fails with `missing_key`.
    pub fn live() -> Self {
        let demo = env::plan_is_demo();
        let http = reqwest::Client::builder().timeout(Duration::from_secs(60)).build().expect("http client");
        Self {
            origin: Self::origin_for_plan(demo).to_string(),
            mode: Mode::Live {
                http,
                key: env::api_key(),
                header: if demo { "x-cg-demo-api-key" } else { "x-cg-pro-api-key" },
            },
            cache: Mutex::new(HashMap::new()),
            capture: Mutex::new(None),
            ttl_cap_ms: AtomicU64::new(0),
        }
    }

    /// Replay client for tests: answers from recorded responses and uses a fixed clock.
    pub fn replay(responses: HashMap<String, Result<Arc<Value>, CgError>>, now_ms: i64, origin: &str) -> Self {
        Self {
            origin: origin.to_string(),
            mode: Mode::Replay { responses, now_ms },
            cache: Mutex::new(HashMap::new()),
            capture: Mutex::new(None),
            ttl_cap_ms: AtomicU64::new(0),
        }
    }

    /// Cap short cache TTLs (<= 15 min) so 1-minute captures see fresh data. `None` removes the cap.
    pub fn set_ttl_cap(&self, cap: Option<Duration>) {
        self.ttl_cap_ms.store(cap.map_or(0, |d| d.as_millis() as u64), Ordering::Relaxed);
    }

    fn effective_ttl(&self, ttl: Duration) -> Duration {
        match self.ttl_cap_ms.load(Ordering::Relaxed) {
            0 => ttl,
            cap if ttl <= Duration::from_secs(15 * 60) => ttl.min(Duration::from_millis(cap)),
            _ => ttl,
        }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn is_replay(&self) -> bool {
        matches!(self.mode, Mode::Replay { .. })
    }

    pub fn now_ms(&self) -> i64 {
        match &self.mode {
            Mode::Replay { now_ms, .. } => *now_ms,
            Mode::Live { .. } => SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64),
        }
    }

    pub fn now_ts(&self) -> Timestamp {
        Timestamp::from_millisecond(self.now_ms()).unwrap_or(Timestamp::UNIX_EPOCH)
    }

    pub fn begin_capture(&self) {
        *self.capture.lock().unwrap() = Some(Vec::new());
    }

    pub fn end_capture(&self) -> Vec<Endpoint> {
        self.capture.lock().unwrap().take().unwrap_or_default()
    }

    fn note(&self, endpoint: Endpoint) {
        if let Some(rows) = self.capture.lock().unwrap().as_mut() {
            rows.push(endpoint);
        }
    }

    pub async fn get(&self, path: &str, ttl: Duration) -> Result<Arc<Value>, CgError> {
        let ttl = self.effective_ttl(ttl);
        let (http, key, header) = match &self.mode {
            Mode::Replay { responses, .. } => {
                return responses.get(path).cloned().unwrap_or_else(|| Err(CgError::new(None, format!("not recorded: {path}"))));
            }
            Mode::Live { http, key, header } => (http, key, *header),
        };
        let hit = {
            let cache = self.cache.lock().unwrap();
            cache.get(path).filter(|(at, _)| at.elapsed() < ttl).map(|(_, body)| body.clone())
        };
        if let Some(body) = hit {
            self.note(Endpoint { path: path.into(), ok: true, cached: true, at: now_iso(), status: None, error: None, body: Some(body.clone()) });
            return Ok(body);
        }
        let Some(key) = key else {
            return Err(CgError {
                status: None,
                message: "Falta COINGECKO_API_KEY. Copiá .env.example a .env en la raíz del repo.".into(),
                missing_key: true,
            });
        };
        let fail = |status: Option<u16>, error: String| {
            self.note(Endpoint { path: path.into(), ok: false, cached: false, at: now_iso(), status, error: Some(error.clone()), body: None });
        };
        let response = match http.get(format!("{}{}", self.origin, path)).header("accept", "application/json").header(header, key).send().await {
            Ok(r) => r,
            Err(e) => {
                let message = sanitize_error(&e.without_url().to_string(), Some(key.as_str()));
                fail(None, message.clone());
                return Err(CgError::new(None, message));
            }
        };
        let status = response.status();
        if !status.is_success() {
            let text: String = response.text().await.unwrap_or_default().chars().take(220).collect();
            fail(Some(status.as_u16()), sanitize_error(&text, Some(key.as_str())));
            let short = path.split('?').next().unwrap_or(path);
            return Err(CgError::new(Some(status.as_u16()), format!("CoinGecko respondió {} en {short}.", status.as_u16())));
        }
        let body: Value = match response.json().await {
            Ok(b) => b,
            Err(e) => {
                let message = sanitize_error(&e.without_url().to_string(), Some(key.as_str()));
                fail(None, message.clone());
                return Err(CgError::new(None, message));
            }
        };
        let body = Arc::new(body);
        self.cache.lock().unwrap().insert(path.to_string(), (Instant::now(), body.clone()));
        self.note(Endpoint { path: path.into(), ok: true, cached: false, at: now_iso(), status: Some(status.as_u16()), error: None, body: Some(body.clone()) });
        Ok(body)
    }
}

#[cfg(test)]
mod tests {
    use super::{sanitize_error, Cg};
    use std::{collections::HashMap, time::Duration};

    #[test]
    fn the_ttl_cap_only_shortens_short_ttls() {
        let cg = Cg::replay(HashMap::new(), 0, "x");
        let mins = |n: u64| Duration::from_secs(n * 60);
        assert_eq!(cg.effective_ttl(mins(5)), mins(5));
        cg.set_ttl_cap(Some(Duration::from_secs(45)));
        assert_eq!(cg.effective_ttl(mins(5)), Duration::from_secs(45));
        assert_eq!(cg.effective_ttl(Duration::from_secs(30)), Duration::from_secs(30));
        assert_eq!(cg.effective_ttl(mins(6 * 60)), mins(6 * 60));
        cg.set_ttl_cap(None);
        assert_eq!(cg.effective_ttl(mins(5)), mins(5));
    }

    #[test]
    fn strips_urls_and_the_api_key() {
        let key = "cg-secret-test-key";
        let raw = format!("error at https://pro-api.coingecko.com/api/v3/rwas?x_cg_pro_api_key={key} boom {key}");
        let out = sanitize_error(&raw, Some(key));
        assert_eq!(out, "error at [url] boom [redacted]");
        assert!(!out.contains(key));
        assert!(!out.contains("http"));
    }

    #[test]
    fn leaves_plain_messages_alone() {
        assert_eq!(sanitize_error("CoinGecko no respondió.", None), "CoinGecko no respondió.");
    }
}
