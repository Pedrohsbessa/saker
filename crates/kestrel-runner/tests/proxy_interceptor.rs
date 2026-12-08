use axum::routing::{get, post};
use axum::{Json, Router};
use kestrel_core::domain::{HttpMethod, ProxyConfig};
use kestrel_runner::LocalProxyServer;
use serde_json::{json, Value};
use tokio::net::TcpListener;

async fn start_upstream_api() -> (String, tokio::task::JoinHandle<()>) {
    let app = Router::new()
        .route("/api/ping", get(|| async { Json(json!({"pong": true})) }))
        .route(
            "/api/echo",
            post(|Json(body): Json<Value>| async move {
                Json(json!({"received": body, "ok": true}))
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), handle)
}

#[tokio::test]
async fn reverse_and_forward_proxy_capture_traffic_and_convert_to_saved_request() {
    let (upstream, upstream_task) = start_upstream_api().await;

    // 1. Reverse Proxy Mode
    let rev_proxy = LocalProxyServer::start(ProxyConfig {
        host: "127.0.0.1".into(),
        port: 0,
        target_base_url: Some(upstream.clone()),
    })
    .await
    .unwrap();
    let mut rx = rev_proxy.subscribe_captures();

    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let resp = client
        .post(format!("{}/api/echo", rev_proxy.proxy_url()))
        .header("X-Trace", "kestrel-test")
        .json(&json!({"sku": "FALCON-1"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let resp_json: Value = resp.json().await.unwrap();
    assert_eq!(resp_json["received"]["sku"], "FALCON-1");

    let captured = tokio::time::timeout(std::time::Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(captured.method, "POST");
    assert_eq!(captured.status, 200);
    assert!(captured.request_body.contains("FALCON-1"));
    assert!(captured.response_body.contains("FALCON-1"));

    // Verify 1-click conversion into SavedRequest
    let saved = captured.to_saved_request();
    let http_spec = saved.http.unwrap();
    assert_eq!(http_spec.method, HttpMethod::Post);
    assert!(http_spec.url.ends_with("/api/echo"));
    assert_eq!(rev_proxy.list_captures().await.len(), 1);
    rev_proxy.stop();

    // 2. Forward HTTP Proxy Mode (HTTP_PROXY style)
    let fwd_proxy = LocalProxyServer::start(ProxyConfig {
        host: "127.0.0.1".into(),
        port: 0,
        target_base_url: None,
    })
    .await
    .unwrap();
    let mut fwd_rx = fwd_proxy.subscribe_captures();

    let proxied_client = reqwest::Client::builder()
        .proxy(reqwest::Proxy::http(fwd_proxy.proxy_url()).unwrap())
        .build()
        .unwrap();
    let ping_resp = proxied_client
        .get(format!("{upstream}/api/ping"))
        .send()
        .await
        .unwrap();
    assert_eq!(ping_resp.status(), 200);

    let fwd_captured = tokio::time::timeout(std::time::Duration::from_secs(2), fwd_rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fwd_captured.method, "GET");
    assert_eq!(fwd_captured.status, 200);
    assert!(fwd_captured.response_body.contains("pong"));

    fwd_proxy.stop();
    upstream_task.abort();
}
