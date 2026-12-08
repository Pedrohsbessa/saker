use kestrel_core::domain::{
    AuthConfig, HttpMethod, HttpRequestSpec, KeyValue, MultipartField, RequestBody, SavedRequest,
};
use kestrel_core::error::{KestrelError, Result};

/// Parses a `curl ...` shell command into a Kestrel `SavedRequest`.
pub fn parse_curl(command: &str) -> Result<SavedRequest> {
    let tokens = tokenize_shell(command);
    if tokens.is_empty() {
        return Err(KestrelError::ImportExport("empty cURL command".into()));
    }

    let mut idx = 0;
    if tokens[0].eq_ignore_ascii_case("curl") {
        idx = 1;
    }

    let mut method: Option<HttpMethod> = None;
    let mut url: Option<String> = None;
    let mut headers: Vec<KeyValue> = Vec::new();
    let mut data_parts: Vec<String> = Vec::new();
    let mut form_fields: Vec<MultipartField> = Vec::new();
    let mut auth = AuthConfig::None;
    let mut verify_tls = true;
    let mut follow_redirects = true;

    while idx < tokens.len() {
        let tok = tokens[idx].as_str();
        match tok {
            "-X" | "--request" => {
                idx += 1;
                if let Some(m) = tokens.get(idx) {
                    method = Some(HttpMethod::parse(m));
                }
            }
            "-H" | "--header" => {
                idx += 1;
                if let Some(h) = tokens.get(idx) {
                    if let Some((k, v)) = h.split_once(':') {
                        headers.push(KeyValue::new(k.trim(), v.trim()));
                    }
                }
            }
            "-d" | "--data" | "--data-raw" | "--data-binary" | "--data-ascii" | "--data-urlencode" => {
                idx += 1;
                if let Some(d) = tokens.get(idx) {
                    data_parts.push(d.clone());
                }
            }
            "-F" | "--form" => {
                idx += 1;
                if let Some(f) = tokens.get(idx) {
                    if let Some((k, v)) = f.split_once('=') {
                        if let Some(path) = v.strip_prefix('@') {
                            form_fields.push(MultipartField {
                                name: k.to_string(),
                                value: String::new(),
                                file_path: Some(path.to_string()),
                                content_type: None,
                                enabled: true,
                            });
                        } else {
                            form_fields.push(MultipartField {
                                name: k.to_string(),
                                value: v.to_string(),
                                file_path: None,
                                content_type: None,
                                enabled: true,
                            });
                        }
                    }
                }
            }
            "-u" | "--user" => {
                idx += 1;
                if let Some(u) = tokens.get(idx) {
                    let (user, pass) = u.split_once(':').unwrap_or((u, ""));
                    auth = AuthConfig::Basic {
                        username: user.to_string(),
                        password: pass.to_string(),
                    };
                }
            }
            "-A" | "--user-agent" => {
                idx += 1;
                if let Some(ua) = tokens.get(idx) {
                    headers.push(KeyValue::new("User-Agent", ua.clone()));
                }
            }
            "-k" | "--insecure" => verify_tls = false,
            "-L" | "--location" => follow_redirects = true,
            "--url" => {
                idx += 1;
                if let Some(u) = tokens.get(idx) {
                    url = Some(u.clone());
                }
            }
            s if s.starts_with('-') => {
                // Skip unknown flags cleanly
            }
            positional => {
                if url.is_none() {
                    url = Some(positional.to_string());
                }
            }
        }
        idx += 1;
    }

    let raw_url = url.ok_or_else(|| {
        KestrelError::ImportExport("no URL found in cURL command".into())
    })?;

    let body = if !form_fields.is_empty() {
        RequestBody::Multipart {
            fields: form_fields,
        }
    } else if !data_parts.is_empty() {
        let joined = data_parts.join("&");
        let is_json_header = headers
            .iter()
            .any(|h| h.key.eq_ignore_ascii_case("content-type") && h.value.contains("json"));
        let looks_json = joined.trim_start().starts_with('{') || joined.trim_start().starts_with('[');
        if is_json_header || looks_json {
            RequestBody::Json { content: joined }
        } else {
            RequestBody::Raw {
                content: joined,
                content_type: "text/plain".to_string(),
            }
        }
    } else {
        RequestBody::None
    };

    let final_method = method.unwrap_or(if matches!(body, RequestBody::None) {
        HttpMethod::Get
    } else {
        HttpMethod::Post
    });

    let mut spec = HttpRequestSpec {
        method: final_method.clone(),
        url: raw_url.clone(),
        headers,
        auth,
        body,
        ..Default::default()
    };
    spec.settings.verify_tls = verify_tls;
    spec.settings.follow_redirects = follow_redirects;

    let name = format!("{final_method} {}", shorten_url(&raw_url));
    Ok(SavedRequest::new_http(name, spec))
}

fn shorten_url(raw: &str) -> String {
    url::Url::parse(raw)
        .map(|u| {
            let path = u.path();
            if path.is_empty() || path == "/" {
                u.host_str().unwrap_or(raw).to_string()
            } else {
                path.to_string()
            }
        })
        .unwrap_or_else(|_| raw.to_string())
}

fn tokenize_shell(input: &str) -> Vec<String> {
    let normalized = input.replace("\\\r\n", " ").replace("\\\n", " ");
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut chars = normalized.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;

    while let Some(c) = chars.next() {
        if in_single {
            if c == '\'' {
                in_single = false;
            } else {
                cur.push(c);
            }
        } else if in_double {
            if c == '"' {
                in_double = false;
            } else if c == '\\' {
                if let Some(next) = chars.next() {
                    cur.push(next);
                }
            } else {
                cur.push(c);
            }
        } else {
            match c {
                '\'' => in_single = true,
                '"' => in_double = true,
                '\\' => {
                    if let Some(next) = chars.next() {
                        cur.push(next);
                    }
                }
                ch if ch.is_whitespace() => {
                    if !cur.is_empty() {
                        tokens.push(std::mem::take(&mut cur));
                    }
                }
                ch => cur.push(ch),
            }
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_complex_multiline_curl() {
        let cmd = r#"curl -X POST 'https://api.example.com/v1/orders' \
          -H 'Authorization: Bearer tok_123' \
          -H 'Content-Type: application/json' \
          -d '{"item":"falcon","qty":2}'"#;

        let req = parse_curl(cmd).unwrap();
        let http = req.http.unwrap();
        assert_eq!(http.method, HttpMethod::Post);
        assert_eq!(http.url, "https://api.example.com/v1/orders");
        assert_eq!(http.headers.len(), 2);
        assert!(matches!(http.body, RequestBody::Json { .. }));
    }
}
