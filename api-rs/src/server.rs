//! HTTP surface: `/health`, `/desk`, `/snapshots`, `/status`, `/backfill`, `/oracle`, and the MacroStrategy
//! routes `/catalog`, `/news`, `/community`, `/tape`, `/weekend` ported from the former Node API.
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use axum::{
    extract::{Path as UrlPath, Query, Request, State},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures::future::{BoxFuture, FutureExt, Shared};
use serde_json::{json, Value};

use crate::{
    anchors,
    bulletin,
    cg::{Cg, CgError},
    desk::{build_desk, Desk},
    snapshots::{data_dir, iso, list_snapshots},
    status,
};

type DeskResult = Result<Arc<Desk>, Arc<CgError>>;

struct Pending {
    id: u64,
    fut: Shared<BoxFuture<'static, DeskResult>>,
    expires: Option<Instant>,
}

/// `/weekend` is served stale-while-revalidate: fresh for `WEEKEND_FRESH`, then the last good body is served
/// while one background refresh runs, up to `WEEKEND_STALE`; past that the request waits for a rebuild.
const WEEKEND_FRESH: Duration = Duration::from_secs(60);
const WEEKEND_STALE: Duration = Duration::from_secs(30 * 60);
/// Bounded: `ids` comes from the client, so at most this many id sets are kept (oldest evicted).
const WEEKEND_KEYS: usize = 32;

pub struct AppState {
    cg: Arc<Cg>,
    pending: Mutex<Option<Pending>>,
    next_id: AtomicU64,
    weekend_cache: Mutex<HashMap<String, (Instant, Value)>>,
    weekend_refreshing: Mutex<HashSet<String>>,
}

impl AppState {
    pub fn new(cg: Arc<Cg>) -> Self {
        Self {
            cg,
            pending: Mutex::new(None),
            next_id: AtomicU64::new(1),
            weekend_cache: Mutex::new(HashMap::new()),
            weekend_refreshing: Mutex::new(HashSet::new()),
        }
    }

    /// One desk build at a time; a successful desk is reused for 60 s, a failure is not kept.
    pub async fn load_desk(&self) -> DeskResult {
        let (id, fut) = {
            let mut guard = self.pending.lock().unwrap();
            let fresh = guard.as_ref().is_some_and(|p| p.expires.is_none_or(|e| Instant::now() < e));
            if fresh {
                let p = guard.as_ref().unwrap();
                (p.id, p.fut.clone())
            } else {
                let id = self.next_id.fetch_add(1, Ordering::Relaxed);
                let cg = self.cg.clone();
                let fut: Shared<BoxFuture<'static, DeskResult>> =
                    async move { build_desk(&cg).await.map(Arc::new).map_err(Arc::new) }.boxed().shared();
                *guard = Some(Pending { id, fut: fut.clone(), expires: None });
                (id, fut)
            }
        };
        let result = fut.await;
        let mut guard = self.pending.lock().unwrap();
        if guard.as_ref().is_some_and(|p| p.id == id) {
            if result.is_ok() {
                if let Some(p) = guard.as_mut() {
                    p.expires.get_or_insert_with(|| Instant::now() + Duration::from_secs(60));
                }
            } else {
                *guard = None;
            }
        }
        result
    }
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "ok": true }))
}

async fn snapshots() -> Json<serde_json::Value> {
    Json(json!({ "snapshots": list_snapshots() }))
}

async fn desk(State(state): State<Arc<AppState>>) -> Response {
    match state.load_desk().await {
        Ok(desk) => Json(&*desk).into_response(),
        Err(error) => {
            let status = if error.missing_key { 503 } else { error.status.unwrap_or(502) };
            (StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY), Json(json!({ "message": error.message }))).into_response()
        }
    }
}

async fn treasury(State(state): State<Arc<AppState>>, UrlPath(id): UrlPath<String>) -> Response {
    match crate::desk::build_timeline(&state.cg, &id).await {
        Some(value) => Json(value).into_response(),
        None => not_found().await,
    }
}

async fn mints(State(state): State<Arc<AppState>>) -> Response {
    match crate::desk::build_mints(&state.cg).await {
        Ok(list) => Json(json!({ "network": "solana", "mints": list })).into_response(),
        Err(error) => {
            let status = if error.missing_key { 503 } else { error.status.unwrap_or(502) };
            (StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY), Json(json!({ "message": error.message }))).into_response()
        }
    }
}

/// Anchors with the server-side recomputation of each hash. The browser repeats the same check.
async fn anchors_list() -> Json<serde_json::Value> {
    let list: Vec<_> = anchors::load()
        .into_iter()
        .map(|a| {
            let verification = anchors::verify(&a);
            let mut v = serde_json::to_value(&a).unwrap_or_default();
            v["verification"] = serde_json::to_value(verification).unwrap_or_default();
            v
        })
        .collect();
    Json(json!({ "cluster": "devnet", "anchors": list }))
}

/// Latest bulletin per kind, built from recorded snapshots. `null` until the data exists.
async fn bulletins(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let now = state.cg.now_ms();
    let out = tokio::task::spawn_blocking(move || {
        let mut map = serde_json::Map::new();
        for kind in ["open", "close", "weekend", "live"] {
            let value = bulletin::select(kind, now).map_or(serde_json::Value::Null, |(cur, prev)| bulletin::generate(kind, &cur, prev.as_ref()));
            map.insert(kind.to_string(), value);
        }
        serde_json::Value::Object(map)
    })
    .await
    .unwrap_or_default();
    Json(json!({ "generatedAt": iso(state.cg.now_ts()), "bulletins": out }))
}

/// Raw snapshot file, so anyone can recompute its sha256. Names are validated: no path tricks.
async fn snapshot_file(UrlPath((day, name)): UrlPath<(String, String)>) -> Response {
    let ok_day = day == "sample" || (day.len() == 10 && day.bytes().all(|b| b.is_ascii_digit() || b == b'-'));
    let ok_name = name.ends_with(".json") && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'));
    if !ok_day || !ok_name {
        return not_found().await;
    }
    match std::fs::read(data_dir().join(&day).join(&name)) {
        Ok(bytes) => ([(header::CONTENT_TYPE, "application/json; charset=utf-8")], bytes).into_response(),
        Err(_) => not_found().await,
    }
}

/// The recorder's `data/status.json` (documented fields only). 404 until the recorder has written it.
async fn recorder_status() -> Response {
    match tokio::task::spawn_blocking(|| status::read_public(&data_dir())).await {
        Ok(Some(value)) => Json(value).into_response(),
        _ => (StatusCode::NOT_FOUND, Json(json!({ "message": "Todavía no hay estado del recorder." }))).into_response(),
    }
}

/// Generated weekend backfill (`data/backfill/weekends.json`, written by the `backfill` tool), served as is.
async fn backfill() -> Response {
    match std::fs::read(data_dir().join("backfill").join("weekends.json")) {
        Ok(bytes) => ([(header::CONTENT_TYPE, "application/json; charset=utf-8")], bytes).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, Json(json!({ "message": "Todavía no se generó el backfill. Correr: docker compose run --rm backfill" }))).into_response(),
    }
}

/// The Weekend Oracle state (`data/oracle.json`, written atomically by the `oracle` service), served as is.
async fn oracle_state() -> Response {
    match std::fs::read(data_dir().join(crate::oracle::FILE_NAME)) {
        Ok(bytes) => ([(header::CONTENT_TYPE, "application/json; charset=utf-8")], bytes).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, Json(json!({ "message": "Todavía no hay estado del oráculo." }))).into_response(),
    }
}


// ---------- MacroStrategy routes, ported from the former Node API (`api/src/index.ts`) ----------

type Params = std::collections::HashMap<String, String>;

fn param<'a>(params: &'a Params, key: &str) -> &'a str {
    params.get(key).map_or("", String::as_str)
}

fn api_error(error: crate::sessiondesk::ApiError) -> Response {
    (StatusCode::from_u16(error.status).unwrap_or(StatusCode::BAD_GATEWAY), Json(json!({ "message": error.message }))).into_response()
}

async fn catalog(State(state): State<Arc<AppState>>) -> Response {
    match crate::catalog::load_catalog(&state.cg).await {
        Ok(body) => Json(body).into_response(),
        Err(error) => api_error(error),
    }
}

async fn news(State(state): State<Arc<AppState>>, Query(params): Query<Params>) -> Response {
    Json(crate::news::load_news(&state.cg, param(&params, "coin")).await).into_response()
}

async fn community(State(state): State<Arc<AppState>>, Query(params): Query<Params>) -> Response {
    let crypto = param(&params, "kind") == "crypto";
    Json(crate::community::load_community(&state.cg, param(&params, "symbol"), crypto).await).into_response()
}

async fn tape(State(state): State<Arc<AppState>>, Query(params): Query<Params>) -> Response {
    let bad = |message: &str| (StatusCode::BAD_REQUEST, Json(json!({ "message": message }))).into_response();
    let Some(tf) = crate::tape::Timeframe::parse(param(&params, "tf")) else {
        return bad("Timeframe is 1d, 1w, or 1M.");
    };
    let coin = param(&params, "coin");
    let pool = param(&params, "pool");
    if !coin.is_empty() && !crate::news::valid_coin_id(coin) {
        return bad("That coin id is not valid.");
    }
    if coin.is_empty() && !crate::tape::is_base58_address(pool) {
        return bad("No Solana pool on this name.");
    }
    match crate::tape::load_tape(&state.cg, pool, coin, tf, param(&params, "label")).await {
        Ok(body) => Json(body).into_response(),
        Err(error) => api_error(error),
    }
}

/// `ids=a,b`: unique, trimmed, valid coin ids, at most 16 (Node `/desk?ids=`).
fn parse_ids(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in raw.split(',').map(str::trim) {
        if crate::news::valid_coin_id(id) && !out.iter().any(|x| x == id) {
            out.push(id.to_string());
        }
    }
    out.truncate(16);
    out
}

fn store_weekend(state: &AppState, key: &str, body: &Value) {
    let mut cache = state.weekend_cache.lock().unwrap();
    if !cache.contains_key(key)
        && cache.len() >= WEEKEND_KEYS
        && let Some(oldest) = cache.iter().min_by_key(|(_, (at, _))| *at).map(|(k, _)| k.clone())
    {
        cache.remove(&oldest);
    }
    cache.insert(key.to_string(), (Instant::now(), body.clone()));
}

async fn weekend(State(state): State<Arc<AppState>>, Query(params): Query<Params>) -> Response {
    let ids = parse_ids(param(&params, "ids"));
    let key = ids.join(",");
    let cached = state.weekend_cache.lock().unwrap().get(&key).map(|(at, body)| (at.elapsed(), body.clone()));
    if let Some((age, body)) = cached {
        if age < WEEKEND_FRESH {
            return Json(body).into_response();
        }
        if age < WEEKEND_STALE {
            if state.weekend_refreshing.lock().unwrap().insert(key.clone()) {
                let state = state.clone();
                tokio::spawn(async move {
                    if let Ok(fresh) = crate::sessiondesk::weekend(&state.cg, &ids).await {
                        store_weekend(&state, &key, &fresh);
                    }
                    state.weekend_refreshing.lock().unwrap().remove(&key);
                });
            }
            return Json(body).into_response();
        }
    }
    match crate::sessiondesk::weekend(&state.cg, &ids).await {
        Ok(body) => {
            store_weekend(&state, &key, &body);
            Json(body).into_response()
        }
        Err(error) => api_error(error),
    }
}

async fn not_found() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "message": "No existe esa ruta." }))).into_response()
}

async fn cors(response: Response) -> Response {
    let mut response = response;
    response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    response
}

async fn only_get_head(request: Request, next: Next) -> Response {
    match *request.method() {
        Method::GET | Method::HEAD => next.run(request).await,
        _ => {
            let mut response = (StatusCode::METHOD_NOT_ALLOWED, Json(json!({ "message": "Solo GET o HEAD." }))).into_response();
            response.headers_mut().insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
            response
        }
    }
}

pub fn router(cg: Arc<Cg>) -> Router {
    routes(Arc::new(AppState::new(cg)))
}

/// Live server: same routes, and the default `/weekend` desk is built once at boot so the first visitor
/// after a restart does not wait for the cold CoinGecko fan-out.
pub fn live_router(cg: Arc<Cg>) -> Router {
    let state = Arc::new(AppState::new(cg));
    let warm = state.clone();
    tokio::spawn(async move {
        if let Ok(body) = crate::sessiondesk::weekend(&warm.cg, &[]).await {
            store_weekend(&warm, "", &body);
        }
    });
    routes(state)
}

fn routes(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/snapshots", get(snapshots))
        .route("/status", get(recorder_status))
        .route("/backfill", get(backfill))
        .route("/oracle", get(oracle_state))
        .route("/desk", get(desk))
        .route("/mints", get(mints))
        .route("/treasury/{id}", get(treasury))
        .route("/anchors", get(anchors_list))
        .route("/bulletins", get(bulletins))
        .route("/snapshot/{day}/{name}", get(snapshot_file))
        .route("/catalog", get(catalog))
        .route("/news", get(news))
        .route("/community", get(community))
        .route("/tape", get(tape))
        .route("/weekend", get(weekend))
        .fallback(not_found)
        .layer(middleware::from_fn(only_get_head))
        .layer(middleware::map_response(cors))
        .with_state(state)
}

pub async fn shutdown_signal<F: Future<Output = ()>>(extra: F) {
    extra.await
}
