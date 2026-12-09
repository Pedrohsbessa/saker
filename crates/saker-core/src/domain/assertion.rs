use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssertionTarget {
    Status,
    ResponseTimeMs,
    BodySizeBytes,
    BodyContains,
    BodyEquals,
    Header,
    JsonPath,
    JsonSchema,
    Regex,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssertionOperator {
    Eq,
    Neq,
    Lt,
    Lte,
    Gt,
    Gte,
    Contains,
    NotContains,
    Exists,
    NotExists,
    Matches,
    IsType,
    ValidSchema,
}

/// TOML- and JSON-compatible expected value (never serializes null into TOML).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ExpectedValue {
    Bool(bool),
    Int(i64),
    Float(f64),
    String(String),
}

impl fmt::Display for ExpectedValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ExpectedValue::Bool(b) => write!(f, "{b}"),
            ExpectedValue::Int(i) => write!(f, "{i}"),
            ExpectedValue::Float(v) => write!(f, "{v}"),
            ExpectedValue::String(s) => write!(f, "{s}"),
        }
    }
}

impl ExpectedValue {
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            ExpectedValue::Int(i) => Some(*i as f64),
            ExpectedValue::Float(v) => Some(*v),
            ExpectedValue::String(s) => s.parse::<f64>().ok(),
            ExpectedValue::Bool(_) => None,
        }
    }

    pub fn as_str_repr(&self) -> String {
        self.to_string()
    }
}

/// Declarative, zero-code assertion stored directly inside a request `.toml`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Assertion {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub target: AssertionTarget,
    /// Path or header name (e.g. `$.data.id` for JsonPath or `content-type` for Header).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub operator: AssertionOperator,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected: Option<ExpectedValue>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssertionResult {
    pub label: String,
    pub passed: bool,
    pub actual: String,
    pub expected: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

fn default_true() -> bool {
    true
}
