use serde::{Deserialize, Serialize};

use kestrel_core::domain::{ApiKeyLocation, AuthConfig, HttpRequestSpec, RequestBody};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CodegenTarget {
    Curl,
    RustReqwest,
    TypeScriptFetch,
    PythonRequests,
    GoNetHttp,
}

/// Generates clean, copy-ready client code snippets from any `HttpRequestSpec`.
pub fn generate_snippet(spec: &HttpRequestSpec, target: CodegenTarget) -> String {
    match target {
        CodegenTarget::Curl => gen_curl(spec),
        CodegenTarget::RustReqwest => gen_rust_reqwest(spec),
        CodegenTarget::TypeScriptFetch => gen_ts_fetch(spec),
        CodegenTarget::PythonRequests => gen_python_requests(spec),
        CodegenTarget::GoNetHttp => gen_go_http(spec),
    }
}

fn resolved_url_with_query(spec: &HttpRequestSpec) -> String {
    let mut pairs: Vec<String> = spec
        .query
        .iter()
        .filter(|q| q.enabled && !q.key.is_empty())
        .map(|q| format!("{}={}", q.key, q.value))
        .collect();
    if let AuthConfig::ApiKey {
        key,
        value,
        location: ApiKeyLocation::Query,
    } = &spec.auth
    {
        if !key.is_empty() {
            pairs.push(format!("{key}={value}"));
        }
    }
    if pairs.is_empty() {
        spec.url.clone()
    } else if spec.url.contains('?') {
        format!("{}&{}", spec.url, pairs.join("&"))
    } else {
        format!("{}?{}", spec.url, pairs.join("&"))
    }
}

fn effective_headers(spec: &HttpRequestSpec) -> Vec<(String, String)> {
    let mut headers: Vec<(String, String)> = spec
        .headers
        .iter()
        .filter(|h| h.enabled && !h.key.is_empty())
        .map(|h| (h.key.clone(), h.value.clone()))
        .collect();

    match &spec.auth {
        AuthConfig::Bearer { token, prefix } => {
            headers.push(("Authorization".into(), format!("{prefix} {token}")));
        }
        AuthConfig::ApiKey {
            key,
            value,
            location: ApiKeyLocation::Header,
        } if !key.is_empty() => {
            headers.push((key.clone(), value.clone()));
        }
        _ => {}
    }

    if matches!(spec.body, RequestBody::Json { .. } | RequestBody::GraphQl { .. })
        && !headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("content-type"))
    {
        headers.push(("Content-Type".into(), "application/json".into()));
    }
    headers
}

fn body_string(body: &RequestBody) -> Option<String> {
    match body {
        RequestBody::Json { content } => Some(content.clone()),
        RequestBody::Raw { content, .. } => Some(content.clone()),
        RequestBody::GraphQl {
            query,
            variables,
            operation_name,
        } => {
            let vars: serde_json::Value = variables
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            Some(
                serde_json::json!({
                    "query": query,
                    "variables": vars,
                    "operationName": operation_name
                })
                .to_string(),
            )
        }
        _ => None,
    }
}

fn gen_curl(spec: &HttpRequestSpec) -> String {
    let mut lines = vec![format!(
        "curl -X {} '{}'",
        spec.method,
        resolved_url_with_query(spec)
    )];
    for (k, v) in effective_headers(spec) {
        lines.push(format!("  -H '{k}: {v}'"));
    }
    if let AuthConfig::Basic { username, password } = &spec.auth {
        lines.push(format!("  -u '{username}:{password}'"));
    }
    if let Some(b) = body_string(&spec.body) {
        let escaped = b.replace('\'', "'\\''");
        lines.push(format!("  -d '{escaped}'"));
    }
    lines.join(" \\\n")
}

fn gen_rust_reqwest(spec: &HttpRequestSpec) -> String {
    let mut out = String::from(
        "use reqwest::Client;\n\n#[tokio::main]\nasync fn main() -> Result<(), Box<dyn std::error::Error>> {\n",
    );
    out.push_str("    let client = Client::new();\n");
    out.push_str(&format!(
        "    let response = client\n        .{}(\"{}\")\n",
        spec.method.to_string().to_lowercase(),
        resolved_url_with_query(spec)
    ));
    for (k, v) in effective_headers(spec) {
        out.push_str(&format!("        .header(\"{k}\", \"{}\")\n", v.replace('"', "\\\"")));
    }
    if let Some(b) = body_string(&spec.body) {
        out.push_str(&format!("        .body(r#\"{b}\"#)\n"));
    }
    out.push_str("        .send()\n        .await?;\n\n");
    out.push_str("    println!(\"Status: {}\", response.status());\n");
    out.push_str("    println!(\"{}\", response.text().await?);\n");
    out.push_str("    Ok(())\n}\n");
    out
}

fn gen_ts_fetch(spec: &HttpRequestSpec) -> String {
    let mut out = format!(
        "const response = await fetch(\"{}\", {{\n  method: \"{}\",\n",
        resolved_url_with_query(spec),
        spec.method
    );
    let headers = effective_headers(spec);
    if !headers.is_empty() {
        out.push_str("  headers: {\n");
        for (k, v) in headers {
            out.push_str(&format!("    \"{k}\": \"{}\",\n", v.replace('"', "\\\"")));
        }
        out.push_str("  },\n");
    }
    if let Some(b) = body_string(&spec.body) {
        out.push_str(&format!("  body: {},\n", serde_json::to_string(&b).unwrap_or_default()));
    }
    out.push_str("});\n\nconst data = await response.text();\nconsole.log(response.status, data);\n");
    out
}

fn gen_python_requests(spec: &HttpRequestSpec) -> String {
    let mut out = String::from("import requests\n\n");
    out.push_str(&format!("url = \"{}\"\n", resolved_url_with_query(spec)));
    let headers = effective_headers(spec);
    if !headers.is_empty() {
        out.push_str("headers = {\n");
        for (k, v) in headers {
            out.push_str(&format!("    \"{k}\": \"{}\",\n", v.replace('"', "\\\"")));
        }
        out.push_str("}\n");
    }
    let mut args = vec![format!("\"{}\"", spec.method), "url".into()];
    if !effective_headers(spec).is_empty() {
        args.push("headers=headers".into());
    }
    if let Some(b) = body_string(&spec.body) {
        out.push_str(&format!("payload = {}\n", serde_json::to_string(&b).unwrap_or_default()));
        args.push("data=payload".into());
    }
    out.push_str(&format!("\nresponse = requests.request({})\nprint(response.status_code, response.text)\n", args.join(", ")));
    out
}

fn gen_go_http(spec: &HttpRequestSpec) -> String {
    let body_expr = match body_string(&spec.body) {
        Some(b) => format!("strings.NewReader({})", serde_json::to_string(&b).unwrap_or_default()),
        None => "nil".into(),
    };
    let mut out = format!(
        "package main\n\nimport (\n\t\"fmt\"\n\t\"io\"\n\t\"net/http\"\n\t\"strings\"\n)\n\nfunc main() {{\n\treq, _ := http.NewRequest(\"{}\", \"{}\", {})\n",
        spec.method,
        resolved_url_with_query(spec),
        body_expr
    );
    for (k, v) in effective_headers(spec) {
        out.push_str(&format!("\treq.Header.Set(\"{k}\", \"{}\")\n", v.replace('"', "\\\"")));
    }
    out.push_str("\tresp, err := http.DefaultClient.Do(req)\n\tif err != nil { panic(err) }\n\tdefer resp.Body.Close()\n\tbody, _ := io.ReadAll(resp.Body)\n\tfmt.Println(resp.Status, string(body))\n}\n");
    out
}
