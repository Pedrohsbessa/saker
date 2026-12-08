use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::request::KeyValue;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct WsRequestSpec {
    pub url: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub headers: Vec<KeyValue>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subprotocols: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub initial_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WsDirection {
    Incoming,
    Outgoing,
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WsEvent {
    pub session_id: String,
    pub timestamp: DateTime<Utc>,
    pub direction: WsDirection,
    pub kind: String,
    pub payload: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct SseRequestSpec {
    pub url: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub headers: Vec<KeyValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_event_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SseEvent {
    pub session_id: String,
    pub timestamp: DateTime<Utc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub event: String,
    pub data: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct GrpcRequestSpec {
    /// Target endpoint, e.g. `http://127.0.0.1:50051` or `https://grpc.example.com:443`.
    pub endpoint: String,
    /// Fully qualified service name, e.g. `helloworld.Greeter`.
    pub service: String,
    /// Method name, e.g. `SayHello`.
    pub method: String,
    /// Optional `.proto` file path (compiled in-memory via `protox`, no `protoc` required).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proto_file: Option<String>,
    /// Additional `.proto` import search directories.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub import_paths: Vec<String>,
    /// JSON representation of the protobuf request message (or initial message).
    #[serde(default = "default_empty_json")]
    pub payload_json: String,
    /// Optional multiple JSON payloads for client-streaming or bidirectional-streaming calls.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stream_messages: Vec<String>,
    /// gRPC request metadata (HTTP/2 headers).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub metadata: Vec<KeyValue>,
    #[serde(default = "default_grpc_timeout")]
    pub timeout_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GrpcCallKind {
    Unary,
    ServerStreaming,
    ClientStreaming,
    BidiStreaming,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrpcMethodInfo {
    pub name: String,
    pub full_name: String,
    pub input_type: String,
    pub output_type: String,
    pub client_streaming: bool,
    pub server_streaming: bool,
    pub sample_payload_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrpcServiceInfo {
    pub full_name: String,
    pub methods: Vec<GrpcMethodInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrpcResponseData {
    pub status_code: i32,
    pub status_name: String,
    pub status_message: String,
    pub payload_json: String,
    /// All JSON messages received (1 for unary/client-stream, N for server/bidi-stream).
    #[serde(default)]
    pub messages: Vec<String>,
    #[serde(default = "default_unary_kind")]
    pub call_kind: GrpcCallKind,
    pub metadata: Vec<(String, String)>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrpcStreamEvent {
    pub session_id: String,
    pub timestamp: DateTime<Utc>,
    pub direction: WsDirection,
    pub kind: String,
    pub payload_json: String,
    pub sequence: usize,
}

fn default_unary_kind() -> GrpcCallKind {
    GrpcCallKind::Unary
}

fn default_empty_json() -> String {
    "{}".to_string()
}

fn default_grpc_timeout() -> u64 {
    15_000
}
