use serde_json::{json, Value};
use uuid::Uuid;

use kestrel_core::domain::{
    ApiKeyLocation, AuthConfig, Collection, Environment, HttpMethod, HttpRequestSpec, KeyValue,
    MultipartField, ProtocolKind, RequestBody, RequestScripts, SavedRequest, Variable,
};
use kestrel_core::error::{KestrelError, Result};
use kestrel_storage::slugify;

/// Imports a Postman Collection v2.1 JSON string into a Kestrel `Collection`,
/// preserving folders, auth, headers, query params, body, variables, and `pm.*` scripts.
pub fn import_postman_collection(json_str: &str) -> Result<Collection> {
    let root: Value = serde_json::from_str(json_str)
        .map_err(|e| KestrelError::ImportExport(format!("invalid Postman collection JSON: {e}")))?;

    let info = root
        .get("info")
        .ok_or_else(|| KestrelError::ImportExport("missing 'info' block in Postman JSON".into()))?;
    let name = info
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Imported Postman Collection")
        .to_string();
    let description = info
        .get("description")
        .and_then(extract_description);

    let auth = root.get("auth").map(parse_auth).unwrap_or_default();
    let variables = root
        .get("variable")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let key = v.get("key").and_then(Value::as_str)?;
                    let val = v.get("value").and_then(Value::as_str).unwrap_or("");
                    let disabled = v.get("disabled").and_then(Value::as_bool).unwrap_or(false);
                    Some(Variable {
                        key: key.to_string(),
                        value: val.to_string(),
                        enabled: !disabled,
                        secret: v.get("type").and_then(Value::as_str) == Some("secret"),
                        description: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let scripts = parse_events(root.get("event"));
    let mut requests = Vec::new();
    let mut order = 1i32;

    if let Some(items) = root.get("item").and_then(Value::as_array) {
        flatten_items(items, None, &mut requests, &mut order);
    }

    Ok(Collection {
        version: 1,
        id: info
            .get("_postman_id")
            .and_then(Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        slug: slugify(&name),
        name,
        description,
        auth,
        variables,
        scripts,
        requests,
        folders: Vec::new(),
    })
}

/// Imports a Postman Environment JSON file into a Kestrel `Environment`.
pub fn import_postman_environment(json_str: &str) -> Result<Environment> {
    let root: Value = serde_json::from_str(json_str)
        .map_err(|e| KestrelError::ImportExport(format!("invalid Postman environment JSON: {e}")))?;
    let name = root
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Imported Environment")
        .to_string();
    let variables = root
        .get("values")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    let key = v.get("key").and_then(Value::as_str)?;
                    let val = v.get("value").and_then(Value::as_str).unwrap_or("");
                    let enabled = v.get("enabled").and_then(Value::as_bool).unwrap_or(true);
                    let secret = v.get("type").and_then(Value::as_str) == Some("secret");
                    Some(Variable {
                        key: key.to_string(),
                        value: val.to_string(),
                        enabled,
                        secret,
                        description: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(Environment {
        version: 1,
        name,
        color: None,
        variables,
    })
}

/// Exports a Kestrel `Collection` back into a Postman Collection v2.1 JSON document.
pub fn export_postman_collection(collection: &Collection) -> Result<String> {
    let items: Vec<Value> = collection
        .requests
        .iter()
        .filter_map(|req| {
            let http = req.http.as_ref()?;
            let mut events = Vec::new();
            if let Some(pre) = &req.scripts.pre_request {
                events.push(json!({
                    "listen": "prerequest",
                    "script": {
                        "type": "text/javascript",
                        "exec": pre.lines().collect::<Vec<_>>()
                    }
                }));
            }
            if let Some(post) = &req.scripts.post_response {
                events.push(json!({
                    "listen": "test",
                    "script": {
                        "type": "text/javascript",
                        "exec": post.lines().collect::<Vec<_>>()
                    }
                }));
            }

            let headers: Vec<Value> = http
                .headers
                .iter()
                .map(|kv| {
                    json!({
                        "key": kv.key,
                        "value": kv.value,
                        "disabled": !kv.enabled
                    })
                })
                .collect();

            let query: Vec<Value> = http
                .query
                .iter()
                .map(|kv| {
                    json!({
                        "key": kv.key,
                        "value": kv.value,
                        "disabled": !kv.enabled
                    })
                })
                .collect();

            let body = export_body(&http.body);
            let auth = export_auth(&http.auth);

            Some(json!({
                "name": req.name,
                "event": events,
                "request": {
                    "method": http.method.to_string(),
                    "header": headers,
                    "auth": auth,
                    "body": body,
                    "url": {
                        "raw": http.url,
                        "query": query
                    }
                }
            }))
        })
        .collect();

    let variables: Vec<Value> = collection
        .variables
        .iter()
        .map(|v| {
            json!({
                "key": v.key,
                "value": if v.secret { "" } else { &v.value },
                "disabled": !v.enabled,
                "type": if v.secret { "secret" } else { "default" }
            })
        })
        .collect();

    let doc = json!({
        "info": {
            "_postman_id": collection.id,
            "name": collection.name,
            "description": collection.description.clone().unwrap_or_default(),
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
        },
        "item": items,
        "variable": variables
    });

    serde_json::to_string_pretty(&doc).map_err(|e| KestrelError::Serialization(e.to_string()))
}

fn flatten_items(
    items: &[Value],
    folder_prefix: Option<&str>,
    out: &mut Vec<SavedRequest>,
    order: &mut i32,
) {
    for item in items {
        let item_name = item
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Untitled Request")
            .to_string();

        if let Some(sub_items) = item.get("item").and_then(Value::as_array) {
            let next_folder = match folder_prefix {
                Some(p) => format!("{p}/{}", slugify(&item_name)),
                None => slugify(&item_name),
            };
            flatten_items(sub_items, Some(&next_folder), out, order);
            continue;
        }

        let Some(req_val) = item.get("request") else {
            continue;
        };

        let (method, url, query, headers, auth, body) = parse_request(req_val);
        let protocol = match &body {
            RequestBody::GraphQl { .. } => ProtocolKind::Graphql,
            _ => ProtocolKind::Http,
        };
        let scripts = parse_events(item.get("event"));

        let mut saved = SavedRequest::new_http(
            item_name,
            HttpRequestSpec {
                method,
                url,
                query,
                headers,
                auth,
                body,
                ..Default::default()
            },
        );
        saved.protocol = protocol;
        saved.sort_order = *order;
        saved.folder_path = folder_prefix.map(ToString::to_string);
        saved.description = req_val.get("description").and_then(extract_description);
        saved.scripts = scripts;
        *order += 1;
        out.push(saved);
    }
}

fn parse_request(
    req_val: &Value,
) -> (
    HttpMethod,
    String,
    Vec<KeyValue>,
    Vec<KeyValue>,
    AuthConfig,
    RequestBody,
) {
    if let Some(url_str) = req_val.as_str() {
        return (
            HttpMethod::Get,
            url_str.to_string(),
            Vec::new(),
            Vec::new(),
            AuthConfig::None,
            RequestBody::None,
        );
    }

    let method = req_val
        .get("method")
        .and_then(Value::as_str)
        .map(HttpMethod::parse)
        .unwrap_or(HttpMethod::Get);

    let (url, query) = parse_url(req_val.get("url"));

    let headers = req_val
        .get("header")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|h| {
                    let key = h.get("key").and_then(Value::as_str)?;
                    let val = h.get("value").and_then(Value::as_str).unwrap_or("");
                    let disabled = h.get("disabled").and_then(Value::as_bool).unwrap_or(false);
                    Some(KeyValue {
                        key: key.to_string(),
                        value: val.to_string(),
                        enabled: !disabled,
                        description: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let auth = req_val.get("auth").map(parse_auth).unwrap_or_default();
    let body = req_val.get("body").map(parse_body).unwrap_or_default();

    (method, url, query, headers, auth, body)
}

fn parse_url(val: Option<&Value>) -> (String, Vec<KeyValue>) {
    let Some(v) = val else {
        return (String::new(), Vec::new());
    };
    if let Some(s) = v.as_str() {
        return (s.to_string(), Vec::new());
    }
    let raw = v
        .get("raw")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let clean_url = raw.split('?').next().unwrap_or(&raw).to_string();
    let query: Vec<KeyValue> = v
        .get("query")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|q| {
                    let key = q.get("key").and_then(Value::as_str)?;
                    let val = q.get("value").and_then(Value::as_str).unwrap_or("");
                    let disabled = q.get("disabled").and_then(Value::as_bool).unwrap_or(false);
                    Some(KeyValue {
                        key: key.to_string(),
                        value: val.to_string(),
                        enabled: !disabled,
                        description: None,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    (if query.is_empty() { raw } else { clean_url }, query)
}

fn parse_auth(val: &Value) -> AuthConfig {
    let kind = val.get("type").and_then(Value::as_str).unwrap_or("noauth");
    let find_kv = |arr_name: &str, k: &str| -> String {
        val.get(arr_name)
            .and_then(Value::as_array)
            .and_then(|arr| {
                arr.iter()
                    .find(|item| item.get("key").and_then(Value::as_str) == Some(k))
            })
            .and_then(|item| item.get("value").and_then(Value::as_str))
            .unwrap_or("")
            .to_string()
    };

    match kind {
        "bearer" => AuthConfig::Bearer {
            token: find_kv("bearer", "token"),
            prefix: "Bearer".to_string(),
        },
        "basic" => AuthConfig::Basic {
            username: find_kv("basic", "username"),
            password: find_kv("basic", "password"),
        },
        "apikey" => {
            let loc = match find_kv("apikey", "in").as_str() {
                "query" => ApiKeyLocation::Query,
                _ => ApiKeyLocation::Header,
            };
            AuthConfig::ApiKey {
                key: find_kv("apikey", "key"),
                value: find_kv("apikey", "value"),
                location: loc,
            }
        }
        _ => AuthConfig::None,
    }
}

fn parse_body(val: &Value) -> RequestBody {
    let mode = val.get("mode").and_then(Value::as_str).unwrap_or("");
    match mode {
        "raw" => {
            let content = val
                .get("raw")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let lang = val
                .pointer("/options/raw/language")
                .and_then(Value::as_str)
                .unwrap_or("text");
            if lang == "json" {
                RequestBody::Json { content }
            } else {
                let ct = match lang {
                    "xml" => "application/xml",
                    "html" => "text/html",
                    "javascript" => "application/javascript",
                    _ => "text/plain",
                };
                RequestBody::Raw {
                    content,
                    content_type: ct.to_string(),
                }
            }
        }
        "urlencoded" => {
            let fields = val
                .get("urlencoded")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|f| {
                            let key = f.get("key").and_then(Value::as_str)?;
                            let v = f.get("value").and_then(Value::as_str).unwrap_or("");
                            let disabled =
                                f.get("disabled").and_then(Value::as_bool).unwrap_or(false);
                            Some(KeyValue {
                                key: key.to_string(),
                                value: v.to_string(),
                                enabled: !disabled,
                                description: None,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            RequestBody::FormUrlEncoded { fields }
        }
        "formdata" => {
            let fields = val
                .get("formdata")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|f| {
                            let name = f.get("key").and_then(Value::as_str)?;
                            let disabled =
                                f.get("disabled").and_then(Value::as_bool).unwrap_or(false);
                            let is_file = f.get("type").and_then(Value::as_str) == Some("file");
                            Some(MultipartField {
                                name: name.to_string(),
                                value: if is_file {
                                    String::new()
                                } else {
                                    f.get("value")
                                        .and_then(Value::as_str)
                                        .unwrap_or("")
                                        .to_string()
                                },
                                file_path: if is_file {
                                    f.get("src").and_then(Value::as_str).map(ToString::to_string)
                                } else {
                                    None
                                },
                                content_type: f
                                    .get("contentType")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string),
                                enabled: !disabled,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            RequestBody::Multipart { fields }
        }
        "graphql" => {
            let gql = val.get("graphql");
            let query = gql
                .and_then(|g| g.get("query"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let variables = gql
                .and_then(|g| g.get("variables"))
                .and_then(Value::as_str)
                .map(ToString::to_string);
            RequestBody::GraphQl {
                query,
                variables,
                operation_name: None,
            }
        }
        "file" => {
            let file_path = val
                .pointer("/file/src")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            RequestBody::Binary { file_path }
        }
        _ => RequestBody::None,
    }
}

fn parse_events(val: Option<&Value>) -> RequestScripts {
    let mut scripts = RequestScripts::default();
    let Some(arr) = val.and_then(Value::as_array) else {
        return scripts;
    };
    for ev in arr {
        let listen = ev.get("listen").and_then(Value::as_str).unwrap_or("");
        let code = ev
            .pointer("/script/exec")
            .and_then(Value::as_array)
            .map(|lines| {
                lines
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        if code.trim().is_empty() {
            continue;
        }
        match listen {
            "prerequest" => scripts.pre_request = Some(code),
            "test" => scripts.post_response = Some(code),
            _ => {}
        }
    }
    scripts
}

fn extract_description(v: &Value) -> Option<String> {
    v.as_str()
        .map(ToString::to_string)
        .or_else(|| v.get("content").and_then(Value::as_str).map(ToString::to_string))
}

fn export_body(body: &RequestBody) -> Value {
    match body {
        RequestBody::None => Value::Null,
        RequestBody::Json { content } => json!({
            "mode": "raw",
            "raw": content,
            "options": { "raw": { "language": "json" } }
        }),
        RequestBody::Raw { content, .. } => json!({
            "mode": "raw",
            "raw": content
        }),
        RequestBody::FormUrlEncoded { fields } => json!({
            "mode": "urlencoded",
            "urlencoded": fields.iter().map(|f| json!({
                "key": f.key, "value": f.value, "disabled": !f.enabled
            })).collect::<Vec<_>>()
        }),
        RequestBody::Multipart { fields } => json!({
            "mode": "formdata",
            "formdata": fields.iter().map(|f| json!({
                "key": f.name,
                "value": f.value,
                "type": if f.file_path.is_some() { "file" } else { "text" },
                "src": f.file_path,
                "disabled": !f.enabled
            })).collect::<Vec<_>>()
        }),
        RequestBody::GraphQl {
            query, variables, ..
        } => json!({
            "mode": "graphql",
            "graphql": { "query": query, "variables": variables.clone().unwrap_or_default() }
        }),
        RequestBody::Binary { file_path } => json!({
            "mode": "file",
            "file": { "src": file_path }
        }),
    }
}

fn export_auth(auth: &AuthConfig) -> Value {
    match auth {
        AuthConfig::Bearer { token, .. } => json!({
            "type": "bearer",
            "bearer": [{ "key": "token", "value": token, "type": "string" }]
        }),
        AuthConfig::Basic { username, password } => json!({
            "type": "basic",
            "basic": [
                { "key": "username", "value": username, "type": "string" },
                { "key": "password", "value": password, "type": "string" }
            ]
        }),
        AuthConfig::ApiKey {
            key,
            value,
            location,
        } => json!({
            "type": "apikey",
            "apikey": [
                { "key": "key", "value": key, "type": "string" },
                { "key": "value", "value": value, "type": "string" },
                { "key": "in", "value": match location { ApiKeyLocation::Header => "header", ApiKeyLocation::Query => "query" }, "type": "string" }
            ]
        }),
        _ => json!({ "type": "noauth" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_postman_v21_collection_with_scripts() {
        let postman_json = r#"{
            "info": {
                "name": "Demo API",
                "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
            },
            "item": [
                {
                    "name": "Users",
                    "item": [
                        {
                            "name": "Create User",
                            "event": [
                                { "listen": "test", "script": { "exec": ["pm.test('201', () => pm.response.to.have.status(201));"] } }
                            ],
                            "request": {
                                "method": "POST",
                                "header": [{ "key": "X-App", "value": "kestrel" }],
                                "body": { "mode": "raw", "raw": "{\"name\":\"Ada\"}", "options": { "raw": { "language": "json" } } },
                                "url": { "raw": "{{base_url}}/users?active=true", "query": [{ "key": "active", "value": "true" }] }
                            }
                        }
                    ]
                }
            ]
        }"#;

        let col = import_postman_collection(postman_json).unwrap();
        assert_eq!(col.name, "Demo API");
        assert_eq!(col.requests.len(), 1);
        assert_eq!(col.requests[0].folder_path.as_deref(), Some("users"));
        assert!(col.requests[0].scripts.post_response.is_some());

        let exported = export_postman_collection(&col).unwrap();
        assert!(exported.contains("Create User"));
    }
}
