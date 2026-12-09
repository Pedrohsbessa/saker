use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use super::request::HttpRequestSpec;
use super::response::HttpResponseData;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScriptPhase {
    PreRequest,
    PostResponse,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsoleLevel {
    Log,
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConsoleEntry {
    pub level: ConsoleLevel,
    pub message: String,
    pub phase: ScriptPhase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestResult {
    pub name: String,
    pub passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScriptContextInput {
    pub phase: ScriptPhase,
    pub request_name: String,
    pub request: HttpRequestSpec,
    pub response: Option<HttpResponseData>,
    pub env_vars: IndexMap<String, String>,
    pub collection_vars: IndexMap<String, String>,
    pub global_vars: IndexMap<String, String>,
    pub local_vars: IndexMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ScriptExecutionResult {
    pub tests: Vec<TestResult>,
    pub console: Vec<ConsoleEntry>,
    pub env_mutations: IndexMap<String, Option<String>>,
    pub collection_mutations: IndexMap<String, Option<String>>,
    pub global_mutations: IndexMap<String, Option<String>>,
    pub local_mutations: IndexMap<String, Option<String>>,
    pub header_mutations: IndexMap<String, Option<String>>,
    #[serde(default)]
    pub url_override: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
}
