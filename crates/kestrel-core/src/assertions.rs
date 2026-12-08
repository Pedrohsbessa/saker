use regex::Regex;
use serde_json::Value;

use crate::domain::{
    Assertion, AssertionOperator, AssertionResult, AssertionTarget, ExpectedValue, HttpResponseData,
};

/// Evaluates all enabled declarative assertions against an HTTP response.
pub fn evaluate_assertions(
    assertions: &[Assertion],
    response: &HttpResponseData,
) -> Vec<AssertionResult> {
    assertions
        .iter()
        .filter(|a| a.enabled)
        .map(|a| evaluate_one(a, response))
        .collect()
}

fn evaluate_one(assertion: &Assertion, response: &HttpResponseData) -> AssertionResult {
    let label = assertion.name.clone().unwrap_or_else(|| {
        format!(
            "{:?} {} {:?}",
            assertion.target,
            assertion.path.as_deref().unwrap_or(""),
            assertion.operator
        )
    });
    let expected_str = assertion
        .expected
        .as_ref()
        .map(ExpectedValue::as_str_repr)
        .unwrap_or_default();

    match assertion.target {
        AssertionTarget::Status => compare_number(
            label,
            response.status as f64,
            &assertion.operator,
            assertion.expected.as_ref(),
        ),
        AssertionTarget::ResponseTimeMs => compare_number(
            label,
            response.timings.total_ms as f64,
            &assertion.operator,
            assertion.expected.as_ref(),
        ),
        AssertionTarget::BodySizeBytes => compare_number(
            label,
            response.size.body_bytes as f64,
            &assertion.operator,
            assertion.expected.as_ref(),
        ),
        AssertionTarget::BodyContains => {
            let passed = response.body_text.contains(&expected_str);
            let final_passed = match assertion.operator {
                AssertionOperator::NotContains => !passed,
                _ => passed,
            };
            AssertionResult {
                label,
                passed: final_passed,
                actual: truncate(&response.body_text, 120),
                expected: expected_str,
                message: if final_passed {
                    None
                } else {
                    Some("Response body did not satisfy substring check".into())
                },
            }
        }
        AssertionTarget::BodyEquals => {
            let passed = match assertion.operator {
                AssertionOperator::Neq => response.body_text != expected_str,
                _ => response.body_text == expected_str,
            };
            AssertionResult {
                label,
                passed,
                actual: truncate(&response.body_text, 120),
                expected: expected_str,
                message: if passed {
                    None
                } else {
                    Some("Response body equality assertion failed".into())
                },
            }
        }
        AssertionTarget::Header => {
            let header_name = assertion.path.as_deref().unwrap_or_default();
            let found = response.header(header_name);
            compare_optional_str(label, found, &assertion.operator, assertion.expected.as_ref())
        }
        AssertionTarget::Regex => match Regex::new(&expected_str) {
            Ok(re) => {
                let matched = re.is_match(&response.body_text);
                AssertionResult {
                    label,
                    passed: matched,
                    actual: truncate(&response.body_text, 120),
                    expected: expected_str,
                    message: if matched {
                        None
                    } else {
                        Some("Regex did not match response body".into())
                    },
                }
            }
            Err(e) => AssertionResult {
                label,
                passed: false,
                actual: String::new(),
                expected: expected_str,
                message: Some(format!("Invalid regex pattern: {e}")),
            },
        },
        AssertionTarget::JsonPath => {
            let path = assertion.path.as_deref().unwrap_or("$");
            match response.json() {
                Ok(json) => {
                    let values = query_json_path(&json, path);
                    evaluate_json_path_values(
                        label,
                        &values,
                        &assertion.operator,
                        assertion.expected.as_ref(),
                    )
                }
                Err(e) => AssertionResult {
                    label,
                    passed: false,
                    actual: "<invalid json>".into(),
                    expected: expected_str,
                    message: Some(format!("Response body is not valid JSON: {e}")),
                },
            }
        }
        AssertionTarget::JsonSchema => match (
            response.json(),
            serde_json::from_str::<Value>(&expected_str),
        ) {
            (Ok(body), Ok(schema)) => {
                let mut errors = Vec::new();
                validate_json_schema(&body, &schema, "$", &mut errors);
                let passed = errors.is_empty();
                AssertionResult {
                    label,
                    passed,
                    actual: if passed {
                        "valid".into()
                    } else {
                        errors.join("; ")
                    },
                    expected: "valid JSON Schema".into(),
                    message: if passed { None } else { Some(errors.join("; ")) },
                }
            }
            (Err(e), _) => AssertionResult {
                label,
                passed: false,
                actual: "<invalid json>".into(),
                expected: "valid JSON Schema".into(),
                message: Some(format!("Response body is not JSON: {e}")),
            },
            (_, Err(e)) => AssertionResult {
                label,
                passed: false,
                actual: String::new(),
                expected: expected_str,
                message: Some(format!("Invalid JSON Schema definition: {e}")),
            },
        },
    }
}

fn compare_number(
    label: String,
    actual: f64,
    op: &AssertionOperator,
    expected: Option<&ExpectedValue>,
) -> AssertionResult {
    let Some(exp) = expected.and_then(ExpectedValue::as_f64) else {
        return AssertionResult {
            label,
            passed: false,
            actual: actual.to_string(),
            expected: expected.map(ToString::to_string).unwrap_or_default(),
            message: Some("Expected numeric value for numeric assertion".into()),
        };
    };

    let passed = match op {
        AssertionOperator::Eq => (actual - exp).abs() < f64::EPSILON,
        AssertionOperator::Neq => (actual - exp).abs() >= f64::EPSILON,
        AssertionOperator::Lt => actual < exp,
        AssertionOperator::Lte => actual <= exp,
        AssertionOperator::Gt => actual > exp,
        AssertionOperator::Gte => actual >= exp,
        _ => false,
    };

    AssertionResult {
        label,
        passed,
        actual: format!("{actual}"),
        expected: format!("{exp}"),
        message: if passed {
            None
        } else {
            Some(format!("Expected {actual} {:?} {exp}", op))
        },
    }
}

fn compare_optional_str(
    label: String,
    actual: Option<&str>,
    op: &AssertionOperator,
    expected: Option<&ExpectedValue>,
) -> AssertionResult {
    let exp = expected.map(ExpectedValue::as_str_repr).unwrap_or_default();
    let passed = match op {
        AssertionOperator::Exists => actual.is_some(),
        AssertionOperator::NotExists => actual.is_none(),
        AssertionOperator::Eq => actual.map(|a| a.eq_ignore_ascii_case(&exp)).unwrap_or(false),
        AssertionOperator::Neq => actual.map(|a| !a.eq_ignore_ascii_case(&exp)).unwrap_or(true),
        AssertionOperator::Contains => actual
            .map(|a| a.to_lowercase().contains(&exp.to_lowercase()))
            .unwrap_or(false),
        AssertionOperator::NotContains => actual
            .map(|a| !a.to_lowercase().contains(&exp.to_lowercase()))
            .unwrap_or(true),
        AssertionOperator::Matches => match (actual, Regex::new(&exp)) {
            (Some(a), Ok(re)) => re.is_match(a),
            _ => false,
        },
        _ => false,
    };

    AssertionResult {
        label,
        passed,
        actual: actual.unwrap_or("<missing>").to_string(),
        expected: exp,
        message: if passed {
            None
        } else {
            Some("Header assertion failed".into())
        },
    }
}

fn evaluate_json_path_values(
    label: String,
    values: &[Value],
    op: &AssertionOperator,
    expected: Option<&ExpectedValue>,
) -> AssertionResult {
    let exp_str = expected.map(ExpectedValue::as_str_repr).unwrap_or_default();
    match op {
        AssertionOperator::Exists => {
            let passed = !values.is_empty();
            return AssertionResult {
                label,
                passed,
                actual: if passed {
                    format!("{} match(es)", values.len())
                } else {
                    "<missing>".into()
                },
                expected: "exists".into(),
                message: if passed {
                    None
                } else {
                    Some("JSONPath did not match any node".into())
                },
            };
        }
        AssertionOperator::NotExists => {
            let passed = values.is_empty();
            return AssertionResult {
                label,
                passed,
                actual: format!("{} match(es)", values.len()),
                expected: "not exists".into(),
                message: if passed {
                    None
                } else {
                    Some("Expected JSONPath node not to exist".into())
                },
            };
        }
        _ => {}
    }

    let Some(first) = values.first() else {
        return AssertionResult {
            label,
            passed: false,
            actual: "<missing>".into(),
            expected: exp_str,
            message: Some("JSONPath did not match any node".into()),
        };
    };

    let actual_str = value_to_plain_string(first);
    let passed = match op {
        AssertionOperator::Eq => matches_expected(first, expected),
        AssertionOperator::Neq => !matches_expected(first, expected),
        AssertionOperator::Lt | AssertionOperator::Lte | AssertionOperator::Gt | AssertionOperator::Gte => {
            match (first.as_f64(), expected.and_then(ExpectedValue::as_f64)) {
                (Some(a), Some(e)) => match op {
                    AssertionOperator::Lt => a < e,
                    AssertionOperator::Lte => a <= e,
                    AssertionOperator::Gt => a > e,
                    AssertionOperator::Gte => a >= e,
                    _ => false,
                },
                _ => false,
            }
        }
        AssertionOperator::Contains => actual_str.contains(&exp_str),
        AssertionOperator::NotContains => !actual_str.contains(&exp_str),
        AssertionOperator::Matches => Regex::new(&exp_str)
            .map(|re| re.is_match(&actual_str))
            .unwrap_or(false),
        AssertionOperator::IsType => json_type_name(first).eq_ignore_ascii_case(&exp_str),
        _ => false,
    };

    AssertionResult {
        label,
        passed,
        actual: actual_str,
        expected: exp_str,
        message: if passed {
            None
        } else {
            Some("JSONPath assertion failed".into())
        },
    }
}

fn matches_expected(actual: &Value, expected: Option<&ExpectedValue>) -> bool {
    match (actual, expected) {
        (Value::Bool(a), Some(ExpectedValue::Bool(e))) => a == e,
        (Value::Number(a), Some(ExpectedValue::Int(e))) => {
            a.as_i64() == Some(*e) || a.as_f64().map(|f| (f - *e as f64).abs() < f64::EPSILON).unwrap_or(false)
        }
        (Value::Number(a), Some(ExpectedValue::Float(e))) => {
            a.as_f64().map(|f| (f - *e).abs() < f64::EPSILON).unwrap_or(false)
        }
        (Value::String(a), Some(ExpectedValue::String(e))) => a == e,
        (v, Some(exp)) => value_to_plain_string(v) == exp.as_str_repr(),
        _ => false,
    }
}

fn value_to_plain_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn json_type_name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

/// Lightweight, dependency-free JSONPath query engine supporting:
/// `$.a.b`, `$.items[0].name`, `$.items[*].id`, `$..field`, `$.items.length`.
pub fn query_json_path(root: &Value, path: &str) -> Vec<Value> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed == "$" {
        return vec![root.clone()];
    }

    let normalized = trimmed.strip_prefix('$').unwrap_or(trimmed);
    let tokens = tokenize_json_path(normalized);
    let mut current = vec![root.clone()];

    for token in tokens {
        let mut next = Vec::new();
        match token {
            PathToken::Field(name) => {
                for node in &current {
                    if name == "length" {
                        if let Some(arr) = node.as_array() {
                            next.push(Value::from(arr.len() as u64));
                            continue;
                        }
                        if let Some(s) = node.as_str() {
                            next.push(Value::from(s.chars().count() as u64));
                            continue;
                        }
                    }
                    if let Some(v) = node.as_object().and_then(|o| o.get(&name)) {
                        next.push(v.clone());
                    }
                }
            }
            PathToken::RecursiveField(name) => {
                for node in &current {
                    collect_recursive(node, &name, &mut next);
                }
            }
            PathToken::Index(idx) => {
                for node in &current {
                    if let Some(arr) = node.as_array() {
                        if let Some(v) = arr.get(idx) {
                            next.push(v.clone());
                        }
                    }
                }
            }
            PathToken::Wildcard => {
                for node in &current {
                    match node {
                        Value::Array(arr) => next.extend(arr.iter().cloned()),
                        Value::Object(map) => next.extend(map.values().cloned()),
                        _ => {}
                    }
                }
            }
        }
        current = next;
        if current.is_empty() {
            break;
        }
    }

    current
}

#[derive(Debug)]
enum PathToken {
    Field(String),
    RecursiveField(String),
    Index(usize),
    Wildcard,
}

fn tokenize_json_path(input: &str) -> Vec<PathToken> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        if chars[i] == '.' {
            if i + 1 < chars.len() && chars[i + 1] == '.' {
                i += 2;
                let start = i;
                while i < chars.len() && chars[i] != '.' && chars[i] != '[' {
                    i += 1;
                }
                let name: String = chars[start..i].iter().collect();
                if !name.is_empty() {
                    tokens.push(PathToken::RecursiveField(name));
                }
            } else {
                i += 1;
                if i < chars.len() && chars[i] == '*' {
                    tokens.push(PathToken::Wildcard);
                    i += 1;
                } else {
                    let start = i;
                    while i < chars.len() && chars[i] != '.' && chars[i] != '[' {
                        i += 1;
                    }
                    let name: String = chars[start..i].iter().collect();
                    if !name.is_empty() {
                        tokens.push(PathToken::Field(name));
                    }
                }
            }
        } else if chars[i] == '[' {
            i += 1;
            let start = i;
            while i < chars.len() && chars[i] != ']' {
                i += 1;
            }
            let inner: String = chars[start..i].iter().collect();
            let inner = inner.trim();
            if inner == "*" {
                tokens.push(PathToken::Wildcard);
            } else if let Ok(idx) = inner.parse::<usize>() {
                tokens.push(PathToken::Index(idx));
            } else {
                let unquoted = inner.trim_matches('\'').trim_matches('"');
                if !unquoted.is_empty() {
                    tokens.push(PathToken::Field(unquoted.to_string()));
                }
            }
            if i < chars.len() && chars[i] == ']' {
                i += 1;
            }
        } else {
            let start = i;
            while i < chars.len() && chars[i] != '.' && chars[i] != '[' {
                i += 1;
            }
            let name: String = chars[start..i].iter().collect();
            if !name.is_empty() {
                tokens.push(PathToken::Field(name));
            }
        }
    }

    tokens
}

fn collect_recursive(node: &Value, field: &str, out: &mut Vec<Value>) {
    match node {
        Value::Object(map) => {
            if let Some(v) = map.get(field) {
                out.push(v.clone());
            }
            for child in map.values() {
                collect_recursive(child, field, out);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_recursive(child, field, out);
            }
        }
        _ => {}
    }
}

/// Pure-Rust JSON Schema validator covering core Draft-7 / 2020-12 keywords.
pub fn validate_json_schema(value: &Value, schema: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = schema.as_object() else {
        return;
    };

    if let Some(expected_type) = obj.get("type") {
        let actual = json_type_name(value);
        let type_ok = match expected_type {
            Value::String(t) => matches_schema_type(value, actual, t),
            Value::Array(arr) => arr
                .iter()
                .filter_map(Value::as_str)
                .any(|t| matches_schema_type(value, actual, t)),
            _ => true,
        };
        if !type_ok {
            errors.push(format!("{path}: expected type {expected_type}, got {actual}"));
            return;
        }
    }

    if let Some(enum_vals) = obj.get("enum").and_then(Value::as_array) {
        if !enum_vals.contains(value) {
            errors.push(format!("{path}: value {value} is not in enum"));
        }
    }

    if let Some(const_val) = obj.get("const") {
        if value != const_val {
            errors.push(format!("{path}: expected constant {const_val}, got {value}"));
        }
    }

    if let Some(s) = value.as_str() {
        if let Some(min) = obj.get("minLength").and_then(Value::as_u64) {
            if (s.chars().count() as u64) < min {
                errors.push(format!("{path}: string shorter than minLength {min}"));
            }
        }
        if let Some(max) = obj.get("maxLength").and_then(Value::as_u64) {
            if (s.chars().count() as u64) > max {
                errors.push(format!("{path}: string longer than maxLength {max}"));
            }
        }
        if let Some(pat) = obj.get("pattern").and_then(Value::as_str) {
            if let Ok(re) = Regex::new(pat) {
                if !re.is_match(s) {
                    errors.push(format!("{path}: string does not match pattern '{pat}'"));
                }
            }
        }
    }

    if let Some(n) = value.as_f64() {
        if let Some(min) = obj.get("minimum").and_then(Value::as_f64) {
            if n < min {
                errors.push(format!("{path}: {n} < minimum {min}"));
            }
        }
        if let Some(max) = obj.get("maximum").and_then(Value::as_f64) {
            if n > max {
                errors.push(format!("{path}: {n} > maximum {max}"));
            }
        }
    }

    if let Some(map) = value.as_object() {
        if let Some(req) = obj.get("required").and_then(Value::as_array) {
            for field in req.iter().filter_map(Value::as_str) {
                if !map.contains_key(field) {
                    errors.push(format!("{path}: missing required property '{field}'"));
                }
            }
        }
        if let Some(props) = obj.get("properties").and_then(Value::as_object) {
            for (k, prop_schema) in props {
                if let Some(v) = map.get(k) {
                    validate_json_schema(v, prop_schema, &format!("{path}.{k}"), errors);
                }
            }
            if obj.get("additionalProperties").and_then(Value::as_bool) == Some(false) {
                for k in map.keys() {
                    if !props.contains_key(k) {
                        errors.push(format!("{path}: unexpected additional property '{k}'"));
                    }
                }
            }
        }
    }

    if let Some(arr) = value.as_array() {
        if let Some(min) = obj.get("minItems").and_then(Value::as_u64) {
            if (arr.len() as u64) < min {
                errors.push(format!("{path}: array has fewer than {min} items"));
            }
        }
        if let Some(max) = obj.get("maxItems").and_then(Value::as_u64) {
            if (arr.len() as u64) > max {
                errors.push(format!("{path}: array has more than {max} items"));
            }
        }
        if let Some(item_schema) = obj.get("items") {
            for (idx, item) in arr.iter().enumerate() {
                validate_json_schema(item, item_schema, &format!("{path}[{idx}]"), errors);
            }
        }
    }
}

fn matches_schema_type(value: &Value, actual: &str, expected: &str) -> bool {
    if expected == "integer" {
        return value.is_i64() || value.is_u64();
    }
    actual == expected
}

fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max_chars).collect();
        t.push_str("...");
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{ResponseHeader, ResponseSize, ResponseTimings};
    use chrono::Utc;

    fn sample_response() -> HttpResponseData {
        HttpResponseData {
            status: 201,
            status_text: "Created".into(),
            http_version: "HTTP/1.1".into(),
            final_url: "https://api.example.com/items".into(),
            headers: vec![ResponseHeader {
                name: "Content-Type".into(),
                value: "application/json; charset=utf-8".into(),
            }],
            cookies: vec![],
            body_text: r#"{"id":42,"name":"Falcon","tags":["fast","rust"]}"#.into(),
            body_is_binary: false,
            content_type: Some("application/json".into()),
            timings: ResponseTimings {
                total_ms: 85,
                ttfb_ms: Some(40),
                download_ms: Some(45),
            },
            size: ResponseSize {
                headers_bytes: 50,
                body_bytes: 49,
                total_bytes: 99,
            },
            timestamp: Utc::now(),
        }
    }

    #[test]
    fn evaluates_declarative_assertions() {
        let resp = sample_response();
        let assertions = vec![
            Assertion {
                name: Some("Status is 201".into()),
                target: AssertionTarget::Status,
                path: None,
                operator: AssertionOperator::Eq,
                expected: Some(ExpectedValue::Int(201)),
                enabled: true,
            },
            Assertion {
                name: Some("Latency < 200ms".into()),
                target: AssertionTarget::ResponseTimeMs,
                path: None,
                operator: AssertionOperator::Lt,
                expected: Some(ExpectedValue::Int(200)),
                enabled: true,
            },
            Assertion {
                name: Some("ID matches".into()),
                target: AssertionTarget::JsonPath,
                path: Some("$.id".into()),
                operator: AssertionOperator::Eq,
                expected: Some(ExpectedValue::Int(42)),
                enabled: true,
            },
            Assertion {
                name: Some("Tags length == 2".into()),
                target: AssertionTarget::JsonPath,
                path: Some("$.tags.length".into()),
                operator: AssertionOperator::Eq,
                expected: Some(ExpectedValue::Int(2)),
                enabled: true,
            },
            Assertion {
                name: Some("Valid Schema".into()),
                target: AssertionTarget::JsonSchema,
                path: None,
                operator: AssertionOperator::ValidSchema,
                expected: Some(ExpectedValue::String(
                    r#"{"type":"object","required":["id","name"],"properties":{"id":{"type":"integer"},"name":{"type":"string"}}}"#.into(),
                )),
                enabled: true,
            },
        ];

        let results = evaluate_assertions(&assertions, &resp);
        assert!(results.iter().all(|r| r.passed), "Results: {results:?}");
    }
}
