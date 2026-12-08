use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::assertion::Assertion;
use super::environment::{Environment, Variable};
use super::protocol::{GrpcRequestSpec, SseRequestSpec, WsRequestSpec};
use super::request::{AuthConfig, HttpRequestSpec};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProtocolKind {
    #[default]
    Http,
    Graphql,
    Websocket,
    Sse,
    Grpc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct RequestScripts {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pre_request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub post_response: Option<String>,
}

/// Canonical saved request document stored as an individual Git-friendly `.toml` file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavedRequest {
    #[serde(default = "default_schema_version")]
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub protocol: ProtocolKind,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http: Option<HttpRequestSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ws: Option<WsRequestSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sse: Option<SseRequestSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grpc: Option<GrpcRequestSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assertions: Vec<Assertion>,
    #[serde(default)]
    pub scripts: RequestScripts,
    /// Relative path inside the workspace (populated by storage adapter, not serialized).
    #[serde(skip)]
    pub file_path: Option<String>,
}

impl SavedRequest {
    pub fn new_http(name: impl Into<String>, spec: HttpRequestSpec) -> Self {
        Self {
            version: default_schema_version(),
            id: Uuid::new_v4().to_string(),
            name: name.into(),
            description: None,
            protocol: ProtocolKind::Http,
            tags: Vec::new(),
            sort_order: 0,
            folder_path: None,
            http: Some(spec),
            ws: None,
            sse: None,
            grpc: None,
            assertions: Vec::new(),
            scripts: RequestScripts::default(),
            file_path: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Collection {
    #[serde(default = "default_schema_version")]
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub auth: AuthConfig,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<Variable>,
    #[serde(default)]
    pub scripts: RequestScripts,
    /// Requests loaded from files inside this collection directory.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requests: Vec<SavedRequest>,
    /// Directory slug inside `collections/`.
    #[serde(default)]
    pub slug: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkspaceManifest {
    #[serde(default = "default_schema_version")]
    pub version: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_environment: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub globals: Vec<Variable>,
}

impl Default for WorkspaceManifest {
    fn default() -> Self {
        Self {
            version: default_schema_version(),
            name: "Kestrel Workspace".to_string(),
            description: None,
            active_environment: None,
            globals: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Workspace {
    pub root_path: String,
    pub manifest: WorkspaceManifest,
    pub collections: Vec<Collection>,
    pub environments: Vec<Environment>,
}

fn default_schema_version() -> u32 {
    1
}
