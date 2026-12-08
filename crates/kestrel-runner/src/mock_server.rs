use axum::body::{to_bytes, Body};
use axum::extract::State;
use axum::http::{HeaderName, HeaderValue, Request, Response, StatusCode};
use axum::Router;
use chrono::Utc;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot, RwLock};
use tower_http::cors::CorsLayer;
use uuid::Uuid;

use kestrel_core::domain::{MockHitLog, MockRoute, MockServerConfig};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::interpolation::VariableScope;

#[derive(Clone)]
struct MockState {
    routes: Arc<RwLock<Vec<MockRoute>>>,
    hit_tx: broadcast::Sender<MockHitLog>,
}

/// Handle to a running local Mock Server with graceful shutdown and live traffic stream.
pub struct RunningMockHandle {
    pub addr: SocketAddr,
    routes: Arc<RwLock<Vec<MockRoute>>>,
    hit_tx: broadcast::Sender<MockHitLog>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl RunningMockHandle {
    pub fn base_url(&self) -> String {
        format!("http://{}", self.addr)
    }

    pub fn subscribe_hits(&self) -> broadcast::Receiver<MockHitLog> {
        self.hit_tx.subscribe()
    }

    pub async fn update_routes(&self, new_routes: Vec<MockRoute>) {
        *self.routes.write().await = new_routes;
    }

    pub fn stop(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

/// Local HTTP Mock Server powered by Axum.
/// Supports dynamic path params (`/users/:id` or `/users/{id}`), simulated latency,
/// response templates (`{{param.id}}`, `{{$uuid}}`), and real-time request inspection.
pub struct LocalMockServer;

impl LocalMockServer {
    pub async fn start(config: MockServerConfig) -> Result<RunningMockHandle> {
        let bind_addr = format!("{}:{}", config.host, config.port);
        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| KestrelError::MockServer(format!("failed binding {bind_addr}: {e}")))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| KestrelError::MockServer(e.to_string()))?;

        let (hit_tx, _) = broadcast::channel(512);
        let routes = Arc::new(RwLock::new(config.routes));
        let state = MockState {
            routes: routes.clone(),
            hit_tx: hit_tx.clone(),
        };

        let mut app = Router::new().fallback(handle_mock_request).with_state(state);
        if config.cors {
            app = app.layer(CorsLayer::permissive());
        }

        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = shutdown_rx.await;
                })
                .await;
        });

        Ok(RunningMockHandle {
            addr: local_addr,
            routes,
            hit_tx,
            shutdown_tx: Some(shutdown_tx),
        })
    }
}

async fn handle_mock_request(State(state): State<MockState>, req: Request<Body>) -> Response<Body> {
    let start = Instant::now();
    let method = req.method().as_str().to_uppercase();
    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    let req_headers: Vec<(String, String)> = req
        .headers()
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("<binary>").to_string()))
        .collect();

    let body_bytes = to_bytes(req.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap_or_default();
    let req_body_str = String::from_utf8_lossy(&body_bytes).to_string();

    let routes = state.routes.read().await.clone();
    let matched = routes
        .into_iter()
        .filter(|r| r.enabled)
        .find_map(|route| {
            let method_ok = route.method.eq_ignore_ascii_case("ANY")
                || route.method.eq_ignore_ascii_case(&method);
            if !method_ok {
                return None;
            }
            match_path_pattern(&route.path, &path).map(|params| (route, params))
        });

    let (status_code, matched_name, resp_builder) = match matched {
        Some((route, params)) => {
            if route.delay_ms > 0 {
                tokio::time::sleep(Duration::from_millis(route.delay_ms)).await;
            }

            let mut scope = VariableScope::default();
            for (k, v) in params {
                scope.local.insert(format!("param.{k}"), v.clone());
                scope.local.insert(k, v);
            }
            // Single-pass, non-recursive substitution without $env:* lookup prevents SSTI.
            let rendered_body = scope.resolve_str_single_pass_no_env(&route.body);

            let status = StatusCode::from_u16(route.status).unwrap_or(StatusCode::OK);
            let mut builder = Response::builder().status(status);
            let mut has_ct = false;
            for (k, v) in &route.headers {
                if k.eq_ignore_ascii_case("content-type") {
                    has_ct = true;
                }
                if let (Ok(hn), Ok(hv)) = (
                    HeaderName::from_bytes(k.as_bytes()),
                    HeaderValue::from_str(v),
                ) {
                    builder = builder.header(hn, hv);
                }
            }
            if !has_ct && (rendered_body.trim_start().starts_with('{') || rendered_body.trim_start().starts_with('[')) {
                builder = builder.header("content-type", "application/json");
            }
            let response = builder
                .body(Body::from(rendered_body))
                .unwrap_or_else(|_| Response::new(Body::empty()));
            (status.as_u16(), Some(route.name), response)
        }
        None => {
            let not_found_json = serde_json::json!({
                "error": "KESTREL_MOCK_NO_ROUTE",
                "message": format!("No mock route matched {} {}", method, path)
            })
            .to_string();
            let response = Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header("content-type", "application/json")
                .body(Body::from(not_found_json))
                .unwrap_or_else(|_| Response::new(Body::empty()));
            (404, None, response)
        }
    };

    let _ = state.hit_tx.send(MockHitLog {
        id: Uuid::new_v4().to_string(),
        timestamp: Utc::now(),
        method,
        path,
        query,
        matched_route: matched_name,
        status: status_code,
        duration_ms: start.elapsed().as_millis() as u64,
        request_headers: req_headers,
        request_body: req_body_str,
    });

    resp_builder
}

/// Matches `/api/users/{id}` or `/api/users/:id` or wildcard `*` against a request path.
fn match_path_pattern(pattern: &str, actual: &str) -> Option<Vec<(String, String)>> {
    let pat_clean = pattern.trim_matches('/');
    let act_clean = actual.trim_matches('/');

    if pat_clean == "*" {
        return Some(Vec::new());
    }

    let pat_segs: Vec<&str> = if pat_clean.is_empty() {
        Vec::new()
    } else {
        pat_clean.split('/').collect()
    };
    let act_segs: Vec<&str> = if act_clean.is_empty() {
        Vec::new()
    } else {
        act_clean.split('/').collect()
    };

    if pat_segs.len() != act_segs.len() {
        return None;
    }

    let mut params = Vec::new();
    for (p, a) in pat_segs.iter().zip(act_segs.iter()) {
        if let Some(name) = p.strip_prefix(':') {
            params.push((name.to_string(), (*a).to_string()));
        } else if p.starts_with('{') && p.ends_with('}') && p.len() > 2 {
            params.push((p[1..p.len() - 1].to_string(), (*a).to_string()));
        } else if *p == "*" {
            continue;
        } else if p != a {
            return None;
        }
    }
    Some(params)
}

#[cfg(test)]
mod tests {
    use super::*;
    use indexmap::IndexMap;
    use kestrel_core::domain::{
        Assertion, AssertionOperator, AssertionTarget, ExpectedValue, HttpMethod, HttpRequestSpec,
        SavedRequest,
    };
    use kestrel_http::ReqwestHttpExecutor;
    use kestrel_script::BoaScriptEngine;

    #[tokio::test]
    async fn end_to_end_mock_server_pipeline_and_load_test() {
        let mut headers = IndexMap::new();
        headers.insert("X-Mocked-By".into(), "Kestrel".into());

        let mock_cfg = MockServerConfig {
            host: "127.0.0.1".into(),
            port: 0,
            cors: true,
            routes: vec![MockRoute {
                id: "r1".into(),
                name: "Get Item".into(),
                method: "GET".into(),
                path: "/api/items/{id}".into(),
                status: 200,
                headers,
                body: r#"{"id":"{{param.id}}","status":"ok","trace":"{{$uuid}}"}"#.into(),
                delay_ms: 0,
                enabled: true,
            }],
        };

        let handle = LocalMockServer::start(mock_cfg).await.unwrap();
        let base = handle.base_url();

        let mut req = SavedRequest::new_http(
            "Fetch Item 99",
            HttpRequestSpec {
                method: HttpMethod::Get,
                url: format!("{base}/api/items/99"),
                ..Default::default()
            },
        );
        req.assertions.push(Assertion {
            name: Some("Status 200".into()),
            target: AssertionTarget::Status,
            path: None,
            operator: AssertionOperator::Eq,
            expected: Some(ExpectedValue::Int(200)),
            enabled: true,
        });
        req.assertions.push(Assertion {
            name: Some("ID equals 99".into()),
            target: AssertionTarget::JsonPath,
            path: Some("$.id".into()),
            operator: AssertionOperator::Eq,
            expected: Some(ExpectedValue::String("99".into())),
            enabled: true,
        });
        req.scripts.post_response = Some(
            r#"
            pm.test("JS sees id=99", function () {
                const body = pm.response.json();
                pm.expect(body.id).to.equal("99");
                pm.environment.set("last_trace", body.trace);
            });
            "#
            .into(),
        );

        let http = Arc::new(ReqwestHttpExecutor::new());
        let scripts = BoaScriptEngine::default();
        let mut scope = VariableScope::default();

        let outcome = crate::pipeline::execute_request_pipeline(
            &req,
            None,
            &mut scope,
            http.as_ref(),
            &scripts,
        )
        .await
        .unwrap();

        assert!(outcome.passed, "outcome failed: {outcome:?}");
        assert!(scope.environment.contains_key("last_trace"));

        // Also verify load tester against the live mock server!
        let load_summary = crate::load_test::run_load_test(
            &kestrel_core::domain::LoadTestConfig {
                request: HttpRequestSpec {
                    method: HttpMethod::Get,
                    url: format!("{base}/api/items/42"),
                    ..Default::default()
                },
                virtual_users: 4,
                duration_secs: 2,
                total_requests: Some(20),
                ramp_up_secs: 0,
            },
            http,
        )
        .await
        .unwrap();

        assert_eq!(load_summary.total_requests, 20);
        assert_eq!(load_summary.successful_requests, 20);

        // Security regression (C3): ensure path param SSTI payload cannot expand $env:*
        let ssti_resp = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("{base}/api/items/%7B%7B$env:PATH%7D%7D"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(!ssti_resp.contains("/usr/bin"), "Mock server must never expand $env:*: {ssti_resp}");

        handle.stop();
    }
}
