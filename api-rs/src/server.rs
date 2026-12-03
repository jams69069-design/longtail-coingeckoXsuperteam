//! HTTP surface: `/health`, `/desk`, `/snapshots`, `/status`, `/backfill`, ... Same JSON as the former Node API.
use std::{
    future::Future,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use axum::{
    extract::{Path as UrlPath, Request, State},
    http::{header, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures::future::{BoxFuture, FutureExt, Shared};
use serde_json::json;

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

pub struct AppState {
    cg: Arc<Cg>,
    pending: Mutex<Option<Pending>>,
    next_id: AtomicU64,
}

impl AppState {
    pub fn new(cg: Arc<Cg>) -> Self {
        Self { cg, pending: Mutex::new(None), next_id: AtomicU64::new(1) }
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
        .fallback(not_found)
        .layer(middleware::from_fn(only_get_head))
        .layer(middleware::map_response(cors))
        .with_state(Arc::new(AppState::new(cg)))
}

pub async fn shutdown_signal<F: Future<Output = ()>>(extra: F) {
    extra.await
}
