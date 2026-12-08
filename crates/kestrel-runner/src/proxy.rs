use axum::body::{to_bytes, Body};
use axum::extract::State;
use axum::http::{HeaderName, HeaderValue, Request, Response, StatusCode};
use axum::Router;
use chrono::Utc;
use std::collections::VecDeque;
use std::net::SocketAddr;
use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot, RwLock};
use url::Url;
use uuid::Uuid;

use kestrel_core::domain::{CapturedExchange, ProxyConfig};
use kestrel_core::error::{KestrelError, Result};

const MAX_CAPTURE_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_STORED_CAPTURES: usize = 500;

#[derive(Clone)]
struct ProxyState {
    local_addr: SocketAddr,
    target_base_url: Option<String>,
    http_client: reqwest::Client,
    loopback_client: reqwest::Client,
    captures: Arc<RwLock<VecDeque<CapturedExchange>>>,
    tx: broadcast::Sender<CapturedExchange>,
}

/// Handle to a running Kestrel local HTTP Proxy Interceptor.
pub struct RunningProxyHandle {
    pub addr: SocketAddr,
    pub target_base_url: Option<String>,
    captures: Arc<RwLock<VecDeque<CapturedExchange>>>,
    tx: broadcast::Sender<CapturedExchange>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl RunningProxyHandle {
    pub fn proxy_url(&self) -> String {
        format!("http://{}", self.addr)
    }

    pub fn subscribe_captures(&self) -> broadcast::Receiver<CapturedExchange> {
        self.tx.subscribe()
    }

    pub async fn list_captures(&self) -> Vec<CapturedExchange> {
        self.captures.read().await.iter().cloned().collect()
    }

    pub async fn clear_captures(&self) {
        self.captures.write().await.clear();
    }

    pub fn stop(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

/// Local HTTP Proxy Interceptor supporting BOTH:
/// - **Forward Proxy mode** (`target_base_url: None` — set `HTTP_PROXY=http://127.0.0.1:<port>`)
/// - **Reverse Proxy mode** (`target_base_url: Some("http://upstream")`)
pub struct LocalProxyServer;

impl LocalProxyServer {
    pub async fn start(config: ProxyConfig) -> Result<RunningProxyHandle> {
        let bind_addr = format!("{}:{}", config.host, config.port);
        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| KestrelError::Http(format!("failed binding proxy {bind_addr}: {e}")))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| KestrelError::Http(e.to_string()))?;

        let http_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| KestrelError::Http(e.to_string()))?;

        let loopback_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| KestrelError::Http(e.to_string()))?;

        let (tx, _) = broadcast::channel(512);
        let captures = Arc::new(RwLock::new(VecDeque::with_capacity(MAX_STORED_CAPTURES)));

        let state = ProxyState {
            local_addr,
            target_base_url: config.target_base_url.clone(),
            http_client,
            loopback_client,
            captures: captures.clone(),
            tx: tx.clone(),
        };

        let app = Router::new().fallback(handle_proxy_request).with_state(state);
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = shutdown_rx.await;
                })
                .await;
        });

        Ok(RunningProxyHandle {
            addr: local_addr,
            target_base_url: config.target_base_url,
            captures,
            tx,
            shutdown_tx: Some(shutdown_tx),
        })
    }
}

async fn handle_proxy_request(
    State(state): State<ProxyState>,
    req: Request<Body>,
) -> Response<Body> {
    let start = Instant::now();
    let method_str = req.method().as_str().to_uppercase();
    let req_headers: Vec<(String, String)> = req
        .headers()
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("<binary>").to_string()))
        .collect();

    // Prevent infinite self-proxying loops (C6).
    if req.headers().contains_key("x-kestrel-proxy-hop") {
        return Response::builder()
            .status(StatusCode::LOOP_DETECTED)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({
                    "error": "KESTREL_PROXY_LOOP_DETECTED",
                    "message": "Request looped back into the Kestrel proxy listener"
                })
                .to_string(),
            ))
            .unwrap_or_else(|_| Response::new(Body::empty()));
    }

    let target_url = match resolve_upstream_url(&req, state.target_base_url.as_deref()) {
        Ok(u) => u,
        Err(msg) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "error": "KESTREL_PROXY_BAD_TARGET", "message": msg })
                        .to_string(),
                ))
                .unwrap_or_else(|_| Response::new(Body::empty()));
        }
    };

    if is_self_target(&target_url, state.local_addr) {
        return Response::builder()
            .status(StatusCode::LOOP_DETECTED)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({
                    "error": "KESTREL_PROXY_LOOP_DETECTED",
                    "message": format!("Target URL '{target_url}' points to the proxy itself")
                })
                .to_string(),
            ))
            .unwrap_or_else(|_| Response::new(Body::empty()));
    }

    let req_body_bytes = to_bytes(req.into_body(), MAX_CAPTURE_BODY_BYTES)
        .await
        .unwrap_or_default();
    let req_body_str = String::from_utf8_lossy(&req_body_bytes).to_string();

    let is_loopback = Url::parse(&target_url)
        .ok()
        .and_then(|u| u.host_str().map(ToString::to_string))
        .map(|h| matches!(h.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]"))
        .unwrap_or(false);
    let client = if is_loopback {
        &state.loopback_client
    } else {
        &state.http_client
    };

    let Ok(reqwest_method) = reqwest::Method::from_str(&method_str) else {
        return Response::builder()
            .status(StatusCode::BAD_REQUEST)
            .body(Body::from("invalid HTTP method"))
            .unwrap_or_else(|_| Response::new(Body::empty()));
    };

    let mut upstream_req = client
        .request(reqwest_method, &target_url)
        .header("x-kestrel-proxy-hop", "1");
    for (k, v) in &req_headers {
        if is_hop_by_hop(k) || k.eq_ignore_ascii_case("host") {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            reqwest::header::HeaderName::from_bytes(k.as_bytes()),
            reqwest::header::HeaderValue::from_str(v),
        ) {
            upstream_req = upstream_req.header(hn, hv);
        }
    }
    if !req_body_bytes.is_empty() {
        upstream_req = upstream_req.body(req_body_bytes.to_vec());
    }

    match upstream_req.send().await {
        Ok(up_resp) => {
            let status_code = up_resp.status().as_u16();
            let resp_headers: Vec<(String, String)> = up_resp
                .headers()
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("<binary>").to_string()))
                .collect();
            let resp_bytes = up_resp.bytes().await.unwrap_or_default();
            let resp_size = resp_bytes.len();
            // Cap captured body preview stored in memory & sent over IPC to MAX_CAPTURE_BODY_BYTES.
            let resp_body_str = if resp_bytes.len() > MAX_CAPTURE_BODY_BYTES {
                format!(
                    "{}\n... [truncated {} bytes]",
                    String::from_utf8_lossy(&resp_bytes[..MAX_CAPTURE_BODY_BYTES]),
                    resp_bytes.len() - MAX_CAPTURE_BODY_BYTES
                )
            } else {
                String::from_utf8_lossy(&resp_bytes).to_string()
            };
            let duration_ms = start.elapsed().as_millis() as u64;

            let exchange = CapturedExchange {
                id: Uuid::new_v4().to_string(),
                timestamp: Utc::now(),
                method: method_str,
                url: target_url,
                request_headers: req_headers,
                request_body: req_body_str,
                status: status_code,
                response_headers: resp_headers.clone(),
                response_body: resp_body_str,
                duration_ms,
                response_size_bytes: resp_size,
            };

            {
                let mut ring = state.captures.write().await;
                if ring.len() >= MAX_STORED_CAPTURES {
                    ring.pop_back();
                }
                ring.push_front(exchange.clone());
            }
            let _ = state.tx.send(exchange);

            let mut builder = Response::builder()
                .status(StatusCode::from_u16(status_code).unwrap_or(StatusCode::OK));
            for (k, v) in &resp_headers {
                if is_hop_by_hop(k) || k.eq_ignore_ascii_case("content-length") {
                    continue;
                }
                if let (Ok(hn), Ok(hv)) = (
                    HeaderName::from_bytes(k.as_bytes()),
                    HeaderValue::from_str(v),
                ) {
                    builder = builder.header(hn, hv);
                }
            }
            builder
                .body(Body::from(resp_bytes))
                .unwrap_or_else(|_| Response::new(Body::empty()))
        }
        Err(e) => Response::builder()
            .status(StatusCode::BAD_GATEWAY)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({
                    "error": "KESTREL_PROXY_UPSTREAM_ERROR",
                    "message": e.to_string()
                })
                .to_string(),
            ))
            .unwrap_or_else(|_| Response::new(Body::empty())),
    }
}

fn resolve_upstream_url(
    req: &Request<Body>,
    target_base_url: Option<&str>,
) -> std::result::Result<String, String> {
    let uri_str = req.uri().to_string();
    // 1. Standard HTTP Forward Proxy absolute URI (`GET http://host/path`)
    if uri_str.starts_with("http://") || uri_str.starts_with("https://") {
        return Ok(uri_str);
    }

    // 2. Transparent Reverse Proxy mode (`target_base_url` configured)
    if let Some(base) = target_base_url {
        let base_trimmed = base.trim_end_matches('/');
        let path_and_q = req
            .uri()
            .path_and_query()
            .map(|pq| pq.as_str())
            .unwrap_or("/");
        return Ok(format!("{base_trimmed}{path_and_q}"));
    }

    // 3. Fallback: reconstruct from Host header for forward proxy requests
    if let Some(host) = req.headers().get("host").and_then(|v| v.to_str().ok()) {
        let path_and_q = req
            .uri()
            .path_and_query()
            .map(|pq| pq.as_str())
            .unwrap_or("/");
        return Ok(format!("http://{host}{path_and_q}"));
    }

    Err("No upstream target URL found (set HTTP_PROXY or configure target_base_url)".into())
}

fn is_self_target(target_url: &str, local_addr: SocketAddr) -> bool {
    let Ok(parsed) = Url::parse(target_url) else {
        return false;
    };
    let port = parsed.port_or_known_default().unwrap_or(0);
    if port != local_addr.port() {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]")
        || host == local_addr.ip().to_string()
}

fn is_hop_by_hop(header: &str) -> bool {
    matches!(
        header.to_ascii_lowercase().as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "proxy-connection"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    )
}
