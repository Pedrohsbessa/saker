use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use super::request::HttpRequestSpec;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadTestConfig {
    pub request: HttpRequestSpec,
    /// Number of concurrent virtual users (tasks).
    #[serde(default = "default_vus")]
    pub virtual_users: usize,
    /// Total duration in seconds (used if `total_requests` is None).
    #[serde(default = "default_duration_secs")]
    pub duration_secs: u64,
    /// Optional fixed total number of requests instead of time-based run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_requests: Option<u64>,
    /// Ramp-up duration in seconds before reaching full VUs.
    #[serde(default)]
    pub ramp_up_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LatencyStats {
    pub min_ms: f64,
    pub mean_ms: f64,
    pub p50_ms: f64,
    pub p90_ms: f64,
    pub p95_ms: f64,
    pub p99_ms: f64,
    pub max_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadTestSummary {
    pub target_url: String,
    pub method: String,
    pub virtual_users: usize,
    pub elapsed_secs: f64,
    pub total_requests: u64,
    pub successful_requests: u64,
    pub failed_requests: u64,
    pub error_rate_pct: f64,
    pub requests_per_sec: f64,
    pub total_bytes_received: u64,
    pub throughput_mb_per_sec: f64,
    pub latency: LatencyStats,
    pub status_counts: IndexMap<u16, u64>,
    pub error_counts: IndexMap<String, u64>,
}

fn default_vus() -> usize {
    10
}

fn default_duration_secs() -> u64 {
    10
}
