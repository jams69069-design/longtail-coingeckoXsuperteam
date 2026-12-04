use std::sync::Arc;

use longtail_api::{cg::Cg, env, server};
use tokio::signal::unix::{signal, SignalKind};

#[tokio::main]
async fn main() {
    let port = env::var("PORT").and_then(|p| p.parse::<u16>().ok()).unwrap_or(8787);
    let host = env::var("HOST").unwrap_or_else(|| "127.0.0.1".to_string());
    let app = server::live_router(Arc::new(Cg::live()));
    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await.expect("bind");
    println!("api http://{host}:{port}");
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    let stop = async move {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = term.recv() => {},
        }
    };
    axum::serve(listener, app).with_graceful_shutdown(server::shutdown_signal(stop)).await.expect("serve");
}
