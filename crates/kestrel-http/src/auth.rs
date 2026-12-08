use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use reqwest::header::{HeaderName, HeaderValue, AUTHORIZATION};
use reqwest::RequestBuilder;
use serde::Deserialize;
use std::collections::HashMap;
use url::Url;

use kestrel_core::domain::{ApiKeyLocation, AuthConfig};
use kestrel_core::error::{KestrelError, Result};

#[derive(Debug, Deserialize)]
struct OAuthTokenResponse {
    access_token: String,
    #[serde(default)]
    token_type: Option<String>,
}

/// Applies the configured authentication strategy onto the outgoing URL & RequestBuilder.
pub async fn apply_auth(
    client: &reqwest::Client,
    mut builder: RequestBuilder,
    url: &mut Url,
    auth: &AuthConfig,
) -> Result<RequestBuilder> {
    match auth {
        AuthConfig::None | AuthConfig::Inherit => Ok(builder),
        AuthConfig::Bearer { token, prefix } => {
            let value = if prefix.trim().is_empty() {
                token.clone()
            } else {
                format!("{} {}", prefix.trim(), token)
            };
            let hv = HeaderValue::from_str(&value)
                .map_err(|e| KestrelError::Validation(format!("invalid bearer token header: {e}")))?;
            builder = builder.header(AUTHORIZATION, hv);
            Ok(builder)
        }
        AuthConfig::Basic { username, password } => {
            let encoded = B64.encode(format!("{username}:{password}"));
            let hv = HeaderValue::from_str(&format!("Basic {encoded}"))
                .map_err(|e| KestrelError::Validation(format!("invalid basic auth header: {e}")))?;
            builder = builder.header(AUTHORIZATION, hv);
            Ok(builder)
        }
        AuthConfig::ApiKey {
            key,
            value,
            location,
        } => {
            if key.trim().is_empty() {
                return Ok(builder);
            }
            match location {
                ApiKeyLocation::Header => {
                    let hn = HeaderName::from_bytes(key.trim().as_bytes()).map_err(|e| {
                        KestrelError::Validation(format!("invalid API key header name: {e}"))
                    })?;
                    let hv = HeaderValue::from_str(value).map_err(|e| {
                        KestrelError::Validation(format!("invalid API key header value: {e}"))
                    })?;
                    builder = builder.header(hn, hv);
                }
                ApiKeyLocation::Query => {
                    url.query_pairs_mut().append_pair(key, value);
                }
            }
            Ok(builder)
        }
        AuthConfig::OAuth2ClientCredentials {
            token_url,
            client_id,
            client_secret,
            scope,
            audience,
        } => {
            let mut form: HashMap<&str, String> = HashMap::new();
            form.insert("grant_type", "client_credentials".to_string());
            form.insert("client_id", client_id.clone());
            form.insert("client_secret", client_secret.clone());
            if let Some(s) = scope {
                if !s.trim().is_empty() {
                    form.insert("scope", s.clone());
                }
            }
            if let Some(a) = audience {
                if !a.trim().is_empty() {
                    form.insert("audience", a.clone());
                }
            }

            let resp = client
                .post(token_url)
                .form(&form)
                .send()
                .await
                .map_err(|e| KestrelError::Http(format!("OAuth2 token exchange failed: {e}")))?;

            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(KestrelError::Http(format!(
                    "OAuth2 token endpoint returned {status}: {body}"
                )));
            }

            let token_resp: OAuthTokenResponse = resp.json().await.map_err(|e| {
                KestrelError::Http(format!("invalid OAuth2 token response JSON: {e}"))
            })?;
            let prefix = token_resp.token_type.unwrap_or_else(|| "Bearer".to_string());
            let hv = HeaderValue::from_str(&format!("{prefix} {}", token_resp.access_token))
                .map_err(|e| KestrelError::Http(format!("invalid OAuth2 token header: {e}")))?;
            builder = builder.header(AUTHORIZATION, hv);
            Ok(builder)
        }
        AuthConfig::OAuth2AuthCodePkce { access_token, .. } => {
            if let Some(tok) = access_token {
                if !tok.trim().is_empty() {
                    let hv = HeaderValue::from_str(&format!("Bearer {}", tok.trim()))
                        .map_err(|e| {
                            KestrelError::Validation(format!("invalid OAuth2 PKCE access token: {e}"))
                        })?;
                    builder = builder.header(AUTHORIZATION, hv);
                }
            }
            Ok(builder)
        }
    }
}
