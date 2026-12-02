//! HTTP surface: `/health`, `/desk`, `/snapshots`. Same JSON as the former Node API.
use std::{
    future::Future,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use axum::{
    extract::State,
    http::{header, HeaderValue, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use futures::future::{BoxFuture, FutureExt, Shared};
use serde_json::json;

use crate::{
    cg::{Cg, CgError},
    desk::{build_desk, Desk},
    snapshots::list_snapshots,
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

async fn not_found() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "message": "No existe esa ruta." }))).into_response()
}

async fn cors(response: Response) -> Response {
    let mut response = response;
    response.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    response
}

pub fn router(cg: Arc<Cg>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/snapshots", get(snapshots))
        .route("/desk", get(desk))
        .fallback(not_found)
        .layer(middleware::map_response(cors))
        .with_state(Arc::new(AppState::new(cg)))
}

pub async fn shutdown_signal<F: Future<Output = ()>>(extra: F) {
    extra.await
}
