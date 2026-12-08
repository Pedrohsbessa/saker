use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};
use url::Url;
use uuid::Uuid;

use kestrel_core::domain::{OAuth2PkceConfig, OAuth2PkceStartInfo, OAuth2TokenResult};
use kestrel_core::error::{KestrelError, Result};

/// Cryptographically generated RFC 7636 PKCE pair + CSRF state token.
#[derive(Debug, Clone)]
pub struct PkcePair {
    pub code_verifier: String,
    pub code_challenge: String,
    pub state: String,
}

/// Generates an RFC 7636 S256 PKCE `code_verifier`, `code_challenge`, and CSRF `state`.
pub fn generate_pkce_pair() -> PkcePair {
    let mut verifier_bytes = [0u8; 32];
    let mut state_bytes = [0u8; 24];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut verifier_bytes);
    rng.fill_bytes(&mut state_bytes);

    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge_digest = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_digest);
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    PkcePair {
        code_verifier,
        code_challenge,
        state,
    }
}

struct PendingPkceSession {
    result_rx: oneshot::Receiver<Result<OAuth2TokenResult>>,
    shutdown_tx: oneshot::Sender<()>,
    timeout_secs: u64,
}

#[derive(Clone)]
struct CallbackState {
    expected_state: String,
    code_verifier: String,
    redirect_uri: String,
    config: OAuth2PkceConfig,
    result_tx: Arc<Mutex<Option<oneshot::Sender<Result<OAuth2TokenResult>>>>>,
    shutdown_tx: Arc<Mutex<Option<oneshot::Sender<()>>>>,
}

#[derive(Debug, Deserialize)]
struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Manages active OAuth 2.0 Authorization Code + PKCE (`S256`) loopback sessions.
#[derive(Clone, Default)]
pub struct OAuth2PkceManager {
    sessions: Arc<Mutex<HashMap<String, PendingPkceSession>>>,
}

impl OAuth2PkceManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Starts a local loopback callback listener (`http://127.0.0.1:<port>/callback`) and
    /// returns the RFC 7636 authorization URL to open in the user's browser.
    pub async fn start_flow(&self, config: OAuth2PkceConfig) -> Result<OAuth2PkceStartInfo> {
        if config.auth_url.trim().is_empty()
            || config.token_url.trim().is_empty()
            || config.client_id.trim().is_empty()
        {
            return Err(KestrelError::Validation(
                "auth_url, token_url, and client_id are required for OAuth2 PKCE".into(),
            ));
        }

        let pair = generate_pkce_pair();
        let bind_addr = format!("127.0.0.1:{}", config.callback_port);
        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| KestrelError::Http(format!("failed binding OAuth callback {bind_addr}: {e}")))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| KestrelError::Http(e.to_string()))?;
        let redirect_uri = format!("http://{local_addr}/callback");

        let mut auth_url = Url::parse(&config.auth_url)
            .map_err(|e| KestrelError::Validation(format!("invalid auth_url: {e}")))?;
        validate_oauth_endpoint_url(&auth_url, "auth_url")?;

        let parsed_token_url = Url::parse(&config.token_url)
            .map_err(|e| KestrelError::Validation(format!("invalid token_url: {e}")))?;
        validate_oauth_endpoint_url(&parsed_token_url, "token_url")?;
        {
            let mut q = auth_url.query_pairs_mut();
            q.append_pair("response_type", "code");
            q.append_pair("client_id", &config.client_id);
            q.append_pair("redirect_uri", &redirect_uri);
            q.append_pair("code_challenge", &pair.code_challenge);
            q.append_pair("code_challenge_method", "S256");
            q.append_pair("state", &pair.state);
            if let Some(scope) = &config.scope {
                if !scope.trim().is_empty() {
                    q.append_pair("scope", scope.trim());
                }
            }
            if let Some(aud) = &config.audience {
                if !aud.trim().is_empty() {
                    q.append_pair("audience", aud.trim());
                }
            }
        }

        let (result_tx, result_rx) = oneshot::channel::<Result<OAuth2TokenResult>>();
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        let (cancel_tx, cancel_rx) = oneshot::channel::<()>();

        let cb_state = CallbackState {
            expected_state: pair.state.clone(),
            code_verifier: pair.code_verifier,
            redirect_uri: redirect_uri.clone(),
            config: config.clone(),
            result_tx: Arc::new(Mutex::new(Some(result_tx))),
            shutdown_tx: Arc::new(Mutex::new(Some(shutdown_tx))),
        };

        let app = Router::new()
            .route("/callback", get(handle_oauth_callback))
            .with_state(cb_state);

        let timeout_secs = config.timeout_secs.clamp(5, 600);
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    tokio::select! {
                        _ = shutdown_rx => {}
                        _ = cancel_rx => {}
                        _ = tokio::time::sleep(Duration::from_secs(timeout_secs)) => {}
                    }
                })
                .await;
        });

        let session_id = Uuid::new_v4().to_string();
        self.sessions.lock().await.insert(
            session_id.clone(),
            PendingPkceSession {
                result_rx,
                shutdown_tx: cancel_tx,
                timeout_secs,
            },
        );

        Ok(OAuth2PkceStartInfo {
            session_id,
            authorization_url: auth_url.to_string(),
            redirect_uri,
            state: pair.state,
            code_challenge: pair.code_challenge,
        })
    }

    /// Awaits the browser callback and PKCE token exchange for an active session.
    pub async fn wait_for_token(&self, session_id: &str) -> Result<OAuth2TokenResult> {
        let pending = self
            .sessions
            .lock()
            .await
            .remove(session_id)
            .ok_or_else(|| KestrelError::NotFound(format!("OAuth2 PKCE session '{session_id}' not found")))?;

        let timeout = Duration::from_secs(pending.timeout_secs);
        match tokio::time::timeout(timeout, pending.result_rx).await {
            Ok(Ok(res)) => {
                let _ = pending.shutdown_tx.send(());
                res
            }
            Ok(Err(_)) => {
                let _ = pending.shutdown_tx.send(());
                Err(KestrelError::Http("OAuth2 PKCE flow cancelled before completion".into()))
            }
            Err(_) => {
                let _ = pending.shutdown_tx.send(());
                Err(KestrelError::Timeout(pending.timeout_secs * 1000))
            }
        }
    }

    pub async fn cancel_flow(&self, session_id: &str) {
        if let Some(pending) = self.sessions.lock().await.remove(session_id) {
            let _ = pending.shutdown_tx.send(());
        }
    }
}

async fn handle_oauth_callback(
    State(state): State<CallbackState>,
    Query(params): Query<CallbackParams>,
) -> (StatusCode, Html<String>) {
    // 1. Strict CSRF state check (reject forged callbacks without tearing down the legitimate session)
    if params.state.as_deref() != Some(state.expected_state.as_str()) {
        return (
            StatusCode::BAD_REQUEST,
            Html(render_status_page(
                "Authorization Rejected",
                "CSRF state parameter mismatch. Please retry from Kestrel.",
                false,
            )),
        );
    }

    if let Some(err) = params.error {
        let desc = params.error_description.unwrap_or_default();
        let msg = format!("OAuth2 provider error '{err}': {desc}");
        finish_session(&state, Err(KestrelError::Http(msg.clone()))).await;
        return (
            StatusCode::BAD_REQUEST,
            Html(render_status_page("Authorization Failed", &msg, false)),
        );
    }

    let Some(code) = params.code.filter(|c| !c.trim().is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Html(render_status_page(
                "Missing Authorization Code",
                "Callback URL did not contain an authorization code.",
                false,
            )),
        );
    };

    match exchange_authorization_code(&state, &code).await {
        Ok(token) => {
            finish_session(&state, Ok(token)).await;
            (
                StatusCode::OK,
                Html(render_status_page(
                    "Kestrel Authorized",
                    "PKCE S256 token exchange succeeded. You can safely close this tab and return to Kestrel.",
                    true,
                )),
            )
        }
        Err(e) => {
            let msg = e.to_string();
            finish_session(&state, Err(e)).await;
            (
                StatusCode::BAD_GATEWAY,
                Html(render_status_page("Token Exchange Failed", &msg, false)),
            )
        }
    }
}

async fn finish_session(state: &CallbackState, outcome: Result<OAuth2TokenResult>) {
    if let Some(tx) = state.result_tx.lock().await.take() {
        let _ = tx.send(outcome);
    }
    if let Some(shutdown) = state.shutdown_tx.lock().await.take() {
        let _ = shutdown.send(());
    }
}

async fn exchange_authorization_code(
    state: &CallbackState,
    code: &str,
) -> Result<OAuth2TokenResult> {
    let client = build_oauth_http_client(&state.config.token_url)?;
    let mut form: HashMap<&str, String> = HashMap::new();
    form.insert("grant_type", "authorization_code".into());
    form.insert("code", code.to_string());
    form.insert("redirect_uri", state.redirect_uri.clone());
    form.insert("client_id", state.config.client_id.clone());
    form.insert("code_verifier", state.code_verifier.clone());
    if let Some(secret) = &state.config.client_secret {
        if !secret.trim().is_empty() {
            form.insert("client_secret", secret.clone());
        }
    }

    let resp = client
        .post(&state.config.token_url)
        .form(&form)
        .send()
        .await
        .map_err(|e| KestrelError::Http(format!("OAuth2 PKCE token exchange request failed: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(KestrelError::Http(format!(
            "OAuth2 token endpoint returned {status}: {body}"
        )));
    }

    resp.json::<OAuth2TokenResult>()
        .await
        .map_err(|e| KestrelError::Http(format!("invalid OAuth2 token JSON: {e}")))
}

/// Refreshes an OAuth 2.0 access token using `grant_type=refresh_token`.
pub async fn refresh_oauth2_token(
    token_url: &str,
    client_id: &str,
    client_secret: Option<&str>,
    refresh_token: &str,
) -> Result<OAuth2TokenResult> {
    let parsed = Url::parse(token_url)
        .map_err(|e| KestrelError::Validation(format!("invalid token_url: {e}")))?;
    validate_oauth_endpoint_url(&parsed, "token_url")?;
    let client = build_oauth_http_client(token_url)?;
    let mut form: HashMap<&str, String> = HashMap::new();
    form.insert("grant_type", "refresh_token".into());
    form.insert("client_id", client_id.to_string());
    form.insert("refresh_token", refresh_token.to_string());
    if let Some(secret) = client_secret {
        if !secret.trim().is_empty() {
            form.insert("client_secret", secret.to_string());
        }
    }

    let resp = client
        .post(token_url)
        .form(&form)
        .send()
        .await
        .map_err(|e| KestrelError::Http(format!("OAuth2 refresh request failed: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(KestrelError::Http(format!(
            "OAuth2 refresh endpoint returned {status}: {body}"
        )));
    }

    resp.json::<OAuth2TokenResult>()
        .await
        .map_err(|e| KestrelError::Http(format!("invalid OAuth2 refresh JSON: {e}")))
}

/// Validates that an OAuth or external browser URL uses `https://` (or `http://` strictly for loopback).
pub fn validate_external_browser_url(raw: &str) -> Result<String> {
    let parsed = Url::parse(raw.trim())
        .map_err(|e| KestrelError::Validation(format!("invalid URL: {e}")))?;
    validate_oauth_endpoint_url(&parsed, "url")?;
    Ok(parsed.to_string())
}

fn validate_oauth_endpoint_url(parsed: &Url, field: &str) -> Result<()> {
    let scheme = parsed.scheme();
    let is_loopback = parsed
        .host_str()
        .map(|h| matches!(h, "127.0.0.1" | "localhost" | "::1" | "[::1]"))
        .unwrap_or(false);
    if scheme == "https" || (scheme == "http" && is_loopback) {
        Ok(())
    } else {
        Err(KestrelError::Validation(format!(
            "{field} must use https:// (or http:// only for localhost/127.0.0.1); got '{scheme}://'"
        )))
    }
}

fn build_oauth_http_client(target_url: &str) -> Result<reqwest::Client> {
    let is_loopback = Url::parse(target_url)
        .ok()
        .and_then(|u| u.host_str().map(ToString::to_string))
        .map(|h| matches!(h.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]"))
        .unwrap_or(false);
    let mut b = reqwest::Client::builder().timeout(Duration::from_secs(20));
    if is_loopback {
        b = b.no_proxy();
    }
    b.build()
        .map_err(|e| KestrelError::Http(format!("OAuth HTTP client build failed: {e}")))
}

fn escape_html(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn render_status_page(title: &str, body: &str, success: bool) -> String {
    let accent = if success { "#10b981" } else { "#f43f5e" };
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>{t}</title></head>\
        <body style=\"margin:0;background:#0b0d11;color:#eef1f6;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;\">\
        <div style=\"max-width:420px;padding:28px;border:1px solid rgba(255,255,255,0.12);border-radius:10px;background:#12151c;\">\
        <h2 style=\"margin:0 0 10px;color:{accent};font-size:18px;\">{t}</h2>\
        <p style=\"margin:0;color:#a2adbf;font-size:14px;line-height:1.5;\">{b}</p>\
        </div></body></html>",
        t = escape_html(title),
        b = escape_html(body)
    )
}
