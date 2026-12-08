use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Form, Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use kestrel_core::domain::OAuth2PkceConfig;
use kestrel_http::oauth_pkce::{generate_pkce_pair, refresh_oauth2_token, OAuth2PkceManager};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

#[derive(Clone, Default)]
struct MockIdpState {
    expected_challenge: Arc<Mutex<String>>,
}

#[derive(Deserialize)]
struct TokenExchangeForm {
    grant_type: String,
    code: Option<String>,
    code_verifier: Option<String>,
    refresh_token: Option<String>,
}

async fn mock_token_endpoint(
    State(state): State<MockIdpState>,
    Form(form): Form<TokenExchangeForm>,
) -> (StatusCode, Json<serde_json::Value>) {
    if form.grant_type == "refresh_token" {
        if form.refresh_token.as_deref() == Some("ref_tok_original") {
            return (
                StatusCode::OK,
                Json(json!({
                    "access_token": "acc_tok_refreshed_999",
                    "token_type": "Bearer",
                    "expires_in": 3600,
                    "refresh_token": "ref_tok_rotated"
                })),
            );
        }
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_grant" })));
    }

    let verifier = form.code_verifier.unwrap_or_default();
    let computed_challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let expected = state.expected_challenge.lock().unwrap().clone();

    if form.grant_type != "authorization_code"
        || form.code.as_deref() != Some("auth_code_xyz")
        || computed_challenge != expected
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "detail": "PKCE S256 mismatch" })),
        );
    }

    (
        StatusCode::OK,
        Json(json!({
            "access_token": "acc_tok_pkce_verified",
            "token_type": "Bearer",
            "expires_in": 3600,
            "refresh_token": "ref_tok_original",
            "scope": "read:api write:api"
        })),
    )
}

#[test]
fn generates_rfc7636_compliant_pkce_s256_pair() {
    let pair = generate_pkce_pair();
    assert!(pair.code_verifier.len() >= 43 && pair.code_verifier.len() <= 128);
    assert!(!pair.code_verifier.contains('='));
    let recomputed = URL_SAFE_NO_PAD.encode(Sha256::digest(pair.code_verifier.as_bytes()));
    assert_eq!(pair.code_challenge, recomputed);
}

#[tokio::test]
async fn pkce_flow_rejects_csrf_state_mismatch_and_verifies_s256_token_exchange() {
    let idp_state = MockIdpState::default();
    let app = Router::new()
        .route("/oauth/token", post(mock_token_endpoint))
        .with_state(idp_state.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let idp_addr = listener.local_addr().unwrap();
    let idp_task = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let manager = OAuth2PkceManager::new();
    let start = manager
        .start_flow(OAuth2PkceConfig {
            auth_url: format!("http://{idp_addr}/oauth/authorize"),
            token_url: format!("http://{idp_addr}/oauth/token"),
            client_id: "kestrel-client".into(),
            client_secret: None,
            scope: Some("read:api write:api".into()),
            audience: None,
            callback_port: 0,
            timeout_secs: 15,
        })
        .await
        .unwrap();

    // Parse authorization URL and verify RFC 7636 parameters
    let auth_url = url::Url::parse(&start.authorization_url).unwrap();
    let q: HashMap<String, String> = auth_url.query_pairs().into_owned().collect();
    assert_eq!(q.get("response_type").map(String::as_str), Some("code"));
    assert_eq!(q.get("code_challenge_method").map(String::as_str), Some("S256"));
    assert_eq!(q.get("code_challenge"), Some(&start.code_challenge));
    assert_eq!(q.get("state"), Some(&start.state));

    *idp_state.expected_challenge.lock().unwrap() = start.code_challenge.clone();

    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    // 1. CSRF Sad Path: forged callback with wrong state must be rejected with 400!
    let bad_resp = http
        .get(format!("{}?code=auth_code_xyz&state=FORGED_STATE", start.redirect_uri))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);

    // 2. Happy Path: legitimate callback with exact matching state
    let ok_resp = http
        .get(format!("{}?code=auth_code_xyz&state={}", start.redirect_uri, start.state))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), StatusCode::OK);

    let token = manager.wait_for_token(&start.session_id).await.unwrap();
    assert_eq!(token.access_token, "acc_tok_pkce_verified");
    assert_eq!(token.refresh_token.as_deref(), Some("ref_tok_original"));

    // 3. Refresh token flow
    let refreshed = refresh_oauth2_token(
        &format!("http://{idp_addr}/oauth/token"),
        "kestrel-client",
        None,
        "ref_tok_original",
    )
    .await
    .unwrap();
    assert_eq!(refreshed.access_token, "acc_tok_refreshed_999");

    idp_task.abort();
}
