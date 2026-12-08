use serde_json::{Map, Value};
use uuid::Uuid;

use kestrel_core::domain::{
    Collection, HttpMethod, HttpRequestSpec, KeyValue, RequestBody, SavedRequest, Variable,
};
use kestrel_core::error::{KestrelError, Result};
use kestrel_storage::slugify;

/// Imports an OpenAPI 3.0 / 3.1 document (JSON or YAML) into a Kestrel `Collection`,
/// auto-generating sample JSON request bodies from component schemas and query/header params.
pub fn import_openapi(raw: &str) -> Result<Collection> {
    let doc: Value = serde_json::from_str(raw)
        .or_else(|_| serde_yaml::from_str(raw))
        .map_err(|e| KestrelError::ImportExport(format!("invalid OpenAPI JSON/YAML: {e}")))?;

    let title = doc
        .pointer("/info/title")
        .and_then(Value::as_str)
        .unwrap_or("Imported OpenAPI")
        .to_string();
    let description = doc
        .pointer("/info/description")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    let server_url = doc
        .pointer("/servers/0/url")
        .and_then(Value::as_str)
        .unwrap_or("http://localhost:8080")
        .trim_end_matches('/')
        .to_string();

    let mut requests = Vec::new();
    let mut order = 1i32;

    if let Some(paths) = doc.get("paths").and_then(Value::as_object) {
        for (path, path_item) in paths {
            let Some(methods_map) = path_item.as_object() else {
                continue;
            };
            for method_name in ["get", "post", "put", "patch", "delete", "head", "options"] {
                let Some(op) = methods_map.get(method_name) else {
                    continue;
                };
                let summary = op
                    .get("summary")
                    .or_else(|| op.get("operationId"))
                    .and_then(Value::as_str)
                    .map(ToString::to_string)
                    .unwrap_or_else(|| format!("{} {}", method_name.to_uppercase(), path));

                let tag_folder = op
                    .pointer("/tags/0")
                    .and_then(Value::as_str)
                    .map(slugify);

                let mut query = Vec::new();
                let mut headers = Vec::new();

                if let Some(params) = op.get("parameters").and_then(Value::as_array) {
                    for p in params {
                        let p_resolved = resolve_ref(&doc, p).unwrap_or(p);
                        let p_name = p_resolved
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let p_in = p_resolved.get("in").and_then(Value::as_str).unwrap_or("");
                        let example = p_resolved
                            .get("example")
                            .map(value_to_str)
                            .unwrap_or_default();
                        match p_in {
                            "query" => query.push(KeyValue::new(p_name, example)),
                            "header" => headers.push(KeyValue::new(p_name, example)),
                            _ => {}
                        }
                    }
                }

                let body = extract_request_body(&doc, op);
                // Convert OpenAPI `{id}` path params to Kestrel `{{id}}` variables
                let kestrel_path = path.replace('{', "{{").replace('}', "}}");
                let full_url = format!("{{{{base_url}}}}{kestrel_path}");

                let mut saved = SavedRequest::new_http(
                    summary,
                    HttpRequestSpec {
                        method: HttpMethod::parse(method_name),
                        url: full_url,
                        query,
                        headers,
                        body,
                        ..Default::default()
                    },
                );
                saved.sort_order = order;
                saved.folder_path = tag_folder;
                saved.description = op
                    .get("description")
                    .and_then(Value::as_str)
                    .map(ToString::to_string);
                order += 1;
                requests.push(saved);
            }
        }
    }

    Ok(Collection {
        version: 1,
        id: Uuid::new_v4().to_string(),
        slug: slugify(&title),
        name: title,
        description,
        auth: Default::default(),
        variables: vec![Variable::new("base_url", server_url)],
        scripts: Default::default(),
        requests,
        folders: Vec::new(),
    })
}

fn extract_request_body(doc: &Value, op: &Value) -> RequestBody {
    let Some(content) = op.pointer("/requestBody/content/application~1json") else {
        return RequestBody::None;
    };
    if let Some(example) = content.get("example") {
        let pretty = serde_json::to_string_pretty(example).unwrap_or_else(|_| "{}".into());
        return RequestBody::Json { content: pretty };
    }
    if let Some(schema) = content.get("schema") {
        let sample = synthesize_schema(doc, schema, 0);
        let pretty = serde_json::to_string_pretty(&sample).unwrap_or_else(|_| "{}".into());
        return RequestBody::Json { content: pretty };
    }
    RequestBody::Json {
        content: "{}".into(),
    }
}

fn resolve_ref<'a>(doc: &'a Value, node: &'a Value) -> Option<&'a Value> {
    let ref_str = node.get("$ref")?.as_str()?;
    let pointer = ref_str.strip_prefix('#')?;
    doc.pointer(pointer)
}

fn synthesize_schema(doc: &Value, schema: &Value, depth: usize) -> Value {
    if depth > 5 {
        return Value::Object(Map::new());
    }
    if let Some(resolved) = resolve_ref(doc, schema) {
        return synthesize_schema(doc, resolved, depth + 1);
    }
    if let Some(ex) = schema.get("example") {
        return ex.clone();
    }
    match schema.get("type").and_then(Value::as_str).unwrap_or("object") {
        "object" => {
            let mut map = Map::new();
            if let Some(props) = schema.get("properties").and_then(Value::as_object) {
                for (k, v) in props {
                    map.insert(k.clone(), synthesize_schema(doc, v, depth + 1));
                }
            }
            Value::Object(map)
        }
        "array" => {
            let item = schema
                .get("items")
                .map(|i| synthesize_schema(doc, i, depth + 1))
                .unwrap_or(Value::Null);
            Value::Array(vec![item])
        }
        "integer" => Value::from(0),
        "number" => Value::from(0.0),
        "boolean" => Value::Bool(true),
        _ => Value::String("string".to_string()),
    }
}

fn value_to_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_openapi_yaml_and_synthesizes_request_body() {
        let yaml = r#"
openapi: 3.0.3
info:
  title: Petstore API
  version: 1.0.0
servers:
  - url: https://pets.example.com
paths:
  /pets/{petId}:
    get:
      summary: Get Pet
      tags: [Pets]
      parameters:
        - name: expand
          in: query
          example: owner
  /pets:
    post:
      summary: Create Pet
      tags: [Pets]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                name:
                  type: string
                  example: Kestrel
                age:
                  type: integer
"#;

        let col = import_openapi(yaml).unwrap();
        assert_eq!(col.name, "Petstore API");
        assert_eq!(col.requests.len(), 2);
        let post = col
            .requests
            .iter()
            .find(|r| r.name == "Create Pet")
            .unwrap();
        match &post.http.as_ref().unwrap().body {
            RequestBody::Json { content } => assert!(content.contains("Kestrel")),
            other => panic!("expected json body, got {other:?}"),
        }
    }
}
