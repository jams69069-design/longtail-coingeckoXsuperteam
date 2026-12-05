use longtail_api::{env, server, social, solana};
use tokio::signal::unix::{SignalKind, signal};

#[tokio::main]
async fn main() {
    let url = env::var("DATABASE_URL").unwrap_or_default();
    if url.is_empty() {
        eprintln!("social: DATABASE_URL is not set");
        std::process::exit(1);
    }
    let rpc = env::var("SOLANA_RPC_URL").unwrap_or_else(|| solana::DEVNET_RPC.to_string());
    if let Err(message) = social::assert_devnet_rpc(&rpc) {
        eprintln!("social: {message}");
        std::process::exit(1);
    }
    let store = match social::PgStore::connect(&url).await {
        Ok(store) => store,
        Err(message) => {
            eprintln!("social: {message}");
            std::process::exit(1);
        }
    };
    let max = env::var("SOCIAL_RATE_PER_MINUTE")
        .and_then(|value| value.parse().ok())
        .unwrap_or(30);
    let state = social::Social::postgres(store, &rpc, max);
    let worker = std::sync::Arc::clone(&state);
    tokio::spawn(async move {
        loop {
            match worker.resolve_due().await {
                Ok(closed) if closed > 0 => println!("social: resolved {closed}"),
                Ok(_) => {}
                Err(()) => eprintln!("social: resolve failed"),
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
    let app = social::router(state);
    let port = env::var("PORT")
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(8790);
    let host = env::var("HOST").unwrap_or_else(|| "127.0.0.1".to_string());
    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .expect("bind");
    println!("social http://{host}:{port}");
    let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
    let stop = async move {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = term.recv() => {},
        }
    };
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(server::shutdown_signal(stop))
    .await
    .expect("serve");
}
