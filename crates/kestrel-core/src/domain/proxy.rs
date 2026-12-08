use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::collection::SavedRequest;
use super::request::{HttpMethod, HttpRequestSpec, KeyValue, RequestBody};

/// Configuration for Kestrel's local HTTP Proxy Interceptor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProxyConfig {
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default = "default_proxy_port")]
    pub port: u16,
    /// When `Some(url)`, runs as a transparent reverse proxy forwarding relative paths to `target_base_url`.
    /// When `None`, runs as a standard HTTP forward proxy (`HTTP_PROXY=http://127.0.0.1:<port>`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_base_url: Option<String>,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            host: default_host(),
            port: default_proxy_port(),
            target_base_url: None,
        }
    }
}

/// Complete HTTP request + response exchange intercepted by Kestrel Proxy.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapturedExchange {
    pub id: String,
    pub timestamp: DateTime<Utc>,
    pub method: String,
    pub url: String,
    pub request_headers: Vec<(String, String)>,
    pub request_body: String,
    pub status: u16,
    pub response_headers: Vec<(String, String)>,
    pub response_body: String,
    pub duration_ms: u64,
    pub response_size_bytes: usize,
}

impl CapturedExchange {
    /// Converts an intercepted HTTP exchange into a replayable Kestrel `SavedRequest`.
    pub fn to_saved_request(&self) -> SavedRequest {
        let headers: Vec<KeyValue> = self
            .request_headers
            .iter()
            .filter(|(k, _)| {
                !matches!(
                    k.to_ascii_lowercase().as_str(),
                    "host" | "content-length" | "connection" | "proxy-connection"
                )
            })
            .map(|(k, v)| {
                let lower = k.to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    "authorization" | "proxy-authorization" | "cookie" | "x-api-key"
                ) {
                    KeyValue::new(
                        k.clone(),
                        format!("{{{{redacted_{}}}}}", lower.replace('-', "_")),
                    )
                } else {
                    KeyValue::new(k.clone(), v.clone())
                }
            })
            .collect();

        let is_json = self.request_headers.iter().any(|(k, v)| {
            k.eq_ignore_ascii_case("content-type") && v.to_ascii_lowercase().contains("json")
        }) || self.request_body.trim_start().starts_with('{')
            || self.request_body.trim_start().starts_with('[');

        let body = if self.request_body.is_empty() {
            RequestBody::None
        } else if is_json {
            RequestBody::Json {
                content: self.request_body.clone(),
            }
        } else {
            let ct = self
                .request_headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("content-type"))
                .map(|(_, v)| v.clone())
                .unwrap_or_else(|| "text/plain".to_string());
            RequestBody::Raw {
                content: self.request_body.clone(),
                content_type: ct,
            }
        };

        let short_name = url::Url::parse(&self.url)
            .map(|u| format!("{} {}", self.method, u.path()))
            .unwrap_or_else(|_| format!("{} {}", self.method, self.url));

        SavedRequest::new_http(
            short_name,
            HttpRequestSpec {
                method: HttpMethod::parse(&self.method),
                url: self.url.clone(),
                headers,
                body,
                ..Default::default()
            },
        )
    }
}

fn default_host() -> String {
    "127.0.0.1".to_string()
}

fn default_proxy_port() -> u16 {
    8888
}
