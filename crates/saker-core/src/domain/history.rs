use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::collection::ProtocolKind;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub timestamp: DateTime<Utc>,
    pub protocol: ProtocolKind,
    pub method: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_name: Option<String>,
    pub status: u16,
    pub duration_ms: u64,
    pub size_bytes: usize,
    pub passed: bool,
    /// Redacted preview of response body (max 8KB) for quick inspection & diff.
    #[serde(default)]
    pub response_preview: String,
}
