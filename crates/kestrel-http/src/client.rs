use async_trait::async_trait;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use reqwest::cookie::Jar;
use reqwest::header::{HeaderName, HeaderValue, CONTENT_TYPE};
use reqwest::multipart::{Form, Part};
use reqwest::redirect::Policy;
use reqwest::{Method, Version};
use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use url::Url;

use crate::auth::apply_auth;
use kestrel_core::domain::{
    HttpMethod, HttpRequestSpec, HttpResponseData, RequestBody, RequestSettings, ResponseCookie,
    ResponseHeader, ResponseSize, ResponseTimings,
};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::HttpExecutor;

/// Production HTTP/REST & GraphQL client backed by `reqwest` + `rustls`.
#[derive(Debug, Clone)]
pub struct ReqwestHttpExecutor {
    cookie_jar: Arc<Jar>,
    default_client: reqwest::Client,
    loopback_client: reqwest::Client,
}

impl Default for ReqwestHttpExecutor {
    fn default() -> Self {
        Self::new()
    }
}

impl ReqwestHttpExecutor {
    pub fn new() -> Self {
        let cookie_jar = Arc::new(Jar::default());
        let default_client = reqwest::Client::builder()
            .cookie_provider(cookie_jar.clone())
            .user_agent(concat!("Kestrel/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("default reqwest client builds");
        let loopback_client = reqwest::Client::builder()
            .cookie_provider(cookie_jar.clone())
            .no_proxy()
            .user_agent(concat!("Kestrel/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("loopback reqwest client builds");
        Self {
            cookie_jar,
            default_client,
            loopback_client,
        }
    }

    fn build_client(&self, settings: &RequestSettings, is_loopback: bool) -> Result<reqwest::Client> {
        let is_default = settings.follow_redirects
            && settings.max_redirects == 10
            && settings.verify_tls
            && settings.proxy_url.is_none()
            && settings.store_cookies;

        if is_default {
            return Ok(if is_loopback {
                self.loopback_client.clone()
            } else {
                self.default_client.clone()
            });
        }

        let mut builder = reqwest::Client::builder()
            .user_agent(concat!("Kestrel/", env!("CARGO_PKG_VERSION")))
            .danger_accept_invalid_certs(!settings.verify_tls)
            .redirect(if settings.follow_redirects {
                Policy::limited(settings.max_redirects)
            } else {
                Policy::none()
            });

        if settings.store_cookies {
            builder = builder.cookie_provider(self.cookie_jar.clone());
        }

        if let Some(proxy_url) = &settings.proxy_url {
            if !proxy_url.trim().is_empty() {
                let proxy = reqwest::Proxy::all(proxy_url)
                    .map_err(|e| KestrelError::Validation(format!("invalid proxy URL: {e}")))?;
                builder = builder.proxy(proxy);
            }
        } else if is_loopback {
            builder = builder.no_proxy();
        }

        builder
            .build()
            .map_err(|e| KestrelError::Http(format!("failed constructing HTTP client: {e}")))
    }
}

#[async_trait]
impl HttpExecutor for ReqwestHttpExecutor {
    async fn execute(&self, spec: &HttpRequestSpec) -> Result<HttpResponseData> {
        if spec.url.trim().is_empty() {
            return Err(KestrelError::Validation("request URL cannot be empty".into()));
        }

        let normalized_url = if spec.url.contains("://") {
            spec.url.clone()
        } else {
            format!("http://{}", spec.url)
        };

        let mut parsed_url = Url::parse(&normalized_url)
            .map_err(|e| KestrelError::Validation(format!("invalid URL '{}': {e}", spec.url)))?;

        for kv in &spec.query {
            if kv.enabled && !kv.key.is_empty() {
                parsed_url.query_pairs_mut().append_pair(&kv.key, &kv.value);
            }
        }

        let is_loopback = matches!(
            parsed_url.host_str(),
            Some("127.0.0.1" | "localhost" | "::1" | "[::1]")
        );
        let client = self.build_client(&spec.settings, is_loopback)?;
        let method = to_reqwest_method(&spec.method)?;

        // Apply auth first (may append API key query param before creating RequestBuilder).
        let mut temp_url = parsed_url.clone();
        let placeholder_builder = client.request(method.clone(), temp_url.clone());
        let _ = placeholder_builder;

        // Build final request after handling query-based API key.
        let mut headers_only_auth = spec.auth.clone();
        if let kestrel_core::domain::AuthConfig::ApiKey {
            key,
            value,
            location: kestrel_core::domain::ApiKeyLocation::Query,
        } = &spec.auth
        {
            if !key.trim().is_empty() {
                temp_url.query_pairs_mut().append_pair(key, value);
            }
            headers_only_auth = kestrel_core::domain::AuthConfig::None;
        }

        let mut builder = client
            .request(method, temp_url.clone())
            .timeout(Duration::from_millis(spec.settings.timeout_ms.max(100)));

        let mut has_content_type = false;
        for kv in &spec.headers {
            if !kv.enabled || kv.key.trim().is_empty() {
                continue;
            }
            if kv.key.eq_ignore_ascii_case("content-type") {
                has_content_type = true;
            }
            let hn = HeaderName::from_bytes(kv.key.trim().as_bytes())
                .map_err(|e| KestrelError::Validation(format!("invalid header '{}': {e}", kv.key)))?;
            let hv = HeaderValue::from_str(&kv.value).map_err(|e| {
                KestrelError::Validation(format!("invalid value for header '{}': {e}", kv.key))
            })?;
            builder = builder.header(hn, hv);
        }

        builder = apply_auth(&client, builder, &mut temp_url, &headers_only_auth).await?;

        match &spec.body {
            RequestBody::None => {}
            RequestBody::Json { content } => {
                if !has_content_type {
                    builder = builder.header(CONTENT_TYPE, "application/json");
                }
                builder = builder.body(content.clone());
            }
            RequestBody::Raw {
                content,
                content_type,
            } => {
                if !has_content_type && !content_type.trim().is_empty() {
                    builder = builder.header(CONTENT_TYPE, content_type.clone());
                }
                builder = builder.body(content.clone());
            }
            RequestBody::FormUrlEncoded { fields } => {
                let pairs: Vec<(String, String)> = fields
                    .iter()
                    .filter(|f| f.enabled && !f.key.is_empty())
                    .map(|f| (f.key.clone(), f.value.clone()))
                    .collect();
                builder = builder.form(&pairs);
            }
            RequestBody::Multipart { fields } => {
                let mut form = Form::new();
                for f in fields.iter().filter(|f| f.enabled && !f.name.is_empty()) {
                    if let Some(file_path) = &f.file_path {
                        if !file_path.trim().is_empty() {
                            let bytes = tokio::fs::read(file_path).await.map_err(|e| {
                                KestrelError::Storage(format!(
                                    "failed reading multipart file '{file_path}': {e}"
                                ))
                            })?;
                            let file_name = std::path::Path::new(file_path)
                                .file_name()
                                .and_then(|s| s.to_str())
                                .unwrap_or("file")
                                .to_string();
                            let mut part = Part::bytes(bytes).file_name(file_name);
                            if let Some(ct) = &f.content_type {
                                part = part.mime_str(ct).map_err(|e| {
                                    KestrelError::Validation(format!("invalid mime '{ct}': {e}"))
                                })?;
                            }
                            form = form.part(f.name.clone(), part);
                            continue;
                        }
                    }
                    form = form.text(f.name.clone(), f.value.clone());
                }
                builder = builder.multipart(form);
            }
            RequestBody::GraphQl {
                query,
                variables,
                operation_name,
            } => {
                if !has_content_type {
                    builder = builder.header(CONTENT_TYPE, "application/json");
                }
                let vars_val: serde_json::Value = match variables {
                    Some(v) if !v.trim().is_empty() => serde_json::from_str(v).map_err(|e| {
                        KestrelError::Validation(format!("invalid GraphQL variables JSON: {e}"))
                    })?,
                    _ => serde_json::Value::Object(serde_json::Map::new()),
                };
                let mut payload = serde_json::json!({
                    "query": query,
                    "variables": vars_val,
                });
                if let Some(op) = operation_name {
                    if !op.trim().is_empty() {
                        payload["operationName"] = serde_json::Value::String(op.clone());
                    }
                }
                builder = builder.json(&payload);
            }
            RequestBody::Binary { file_path } => {
                let bytes = tokio::fs::read(file_path).await.map_err(|e| {
                    KestrelError::Storage(format!("failed reading binary body '{file_path}': {e}"))
                })?;
                if !has_content_type {
                    builder = builder.header(CONTENT_TYPE, "application/octet-stream");
                }
                builder = builder.body(bytes);
            }
        }

        let start = Instant::now();
        let resp = builder.send().await.map_err(|e| {
            if e.is_timeout() {
                KestrelError::Timeout(spec.settings.timeout_ms)
            } else {
                KestrelError::Http(e.to_string())
            }
        })?;
        let ttfb_ms = start.elapsed().as_millis() as u64;

        let status = resp.status().as_u16();
        let status_text = resp
            .status()
            .canonical_reason()
            .unwrap_or("Unknown")
            .to_string();
        let http_version = format_version(resp.version());
        let final_url = resp.url().to_string();

        let mut headers = Vec::new();
        let mut cookies = Vec::new();
        let mut headers_bytes = 0usize;
        let mut content_type = None;

        for (name, val) in resp.headers() {
            let val_str = val.to_str().unwrap_or("<binary>").to_string();
            headers_bytes += name.as_str().len() + val_str.len() + 4;
            if name == CONTENT_TYPE {
                content_type = Some(val_str.clone());
            }
            if name.as_str().eq_ignore_ascii_case("set-cookie") {
                cookies.push(parse_set_cookie(&val_str));
            }
            headers.push(ResponseHeader {
                name: name.to_string(),
                value: val_str,
            });
        }

        let body_bytes_raw = resp
            .bytes()
            .await
            .map_err(|e| KestrelError::Http(format!("failed reading response body: {e}")))?;
        let total_ms = start.elapsed().as_millis() as u64;
        let download_ms = total_ms.saturating_sub(ttfb_ms);
        let body_bytes = body_bytes_raw.len();

        let (body_text, body_is_binary) = match std::str::from_utf8(&body_bytes_raw) {
            Ok(text) => (text.to_string(), false),
            Err(_) => (B64.encode(&body_bytes_raw), true),
        };

        Ok(HttpResponseData {
            status,
            status_text,
            http_version,
            final_url,
            headers,
            cookies,
            body_text,
            body_is_binary,
            content_type,
            timings: ResponseTimings {
                total_ms,
                ttfb_ms: Some(ttfb_ms),
                download_ms: Some(download_ms),
            },
            size: ResponseSize {
                headers_bytes,
                body_bytes,
                total_bytes: headers_bytes + body_bytes,
            },
            timestamp: Utc::now(),
        })
    }
}

fn to_reqwest_method(m: &HttpMethod) -> Result<Method> {
    match m {
        HttpMethod::Get => Ok(Method::GET),
        HttpMethod::Post => Ok(Method::POST),
        HttpMethod::Put => Ok(Method::PUT),
        HttpMethod::Patch => Ok(Method::PATCH),
        HttpMethod::Delete => Ok(Method::DELETE),
        HttpMethod::Head => Ok(Method::HEAD),
        HttpMethod::Options => Ok(Method::OPTIONS),
        HttpMethod::Trace => Ok(Method::TRACE),
        HttpMethod::Custom(s) => Method::from_str(s.trim())
            .map_err(|e| KestrelError::Validation(format!("invalid HTTP method '{s}': {e}"))),
    }
}

fn format_version(v: Version) -> String {
    match v {
        Version::HTTP_09 => "HTTP/0.9",
        Version::HTTP_10 => "HTTP/1.0",
        Version::HTTP_11 => "HTTP/1.1",
        Version::HTTP_2 => "HTTP/2",
        Version::HTTP_3 => "HTTP/3",
        _ => "HTTP/?",
    }
    .to_string()
}

fn parse_set_cookie(raw: &str) -> ResponseCookie {
    let mut parts = raw.split(';').map(str::trim);
    let first = parts.next().unwrap_or_default();
    let (name, value) = first.split_once('=').unwrap_or((first, ""));
    let mut cookie = ResponseCookie {
        name: name.to_string(),
        value: value.to_string(),
        ..Default::default()
    };
    for attr in parts {
        if attr.eq_ignore_ascii_case("httponly") {
            cookie.http_only = true;
        } else if attr.eq_ignore_ascii_case("secure") {
            cookie.secure = true;
        } else if let Some((k, v)) = attr.split_once('=') {
            match k.trim().to_ascii_lowercase().as_str() {
                "domain" => cookie.domain = Some(v.trim().to_string()),
                "path" => cookie.path = Some(v.trim().to_string()),
                "expires" => cookie.expires = Some(v.trim().to_string()),
                _ => {}
            }
        }
    }
    cookie
}
