#![forbid(unsafe_code)]

//! # kestrel-runner
//!
//! Application-layer orchestration engines for Kestrel:
//! - Full request pipeline (Pre-request -> Interpolate -> HTTP -> Post-response -> Assertions)
//! - Collection Runner (iterations, CSV/JSON data-driven, JUnit XML)
//! - Native Rust Load Tester (concurrent VUs, HDR histogram p50/p90/p95/p99, RPS)
//! - Local Axum Mock Server with live traffic inspection
//! - Local HTTP Proxy Interceptor (Forward & Reverse proxy traffic capture)

pub mod load_test;
pub mod mock_server;
pub mod pipeline;
pub mod proxy;
pub mod runner;

pub use load_test::run_load_test;
pub use mock_server::{LocalMockServer, RunningMockHandle};
pub use pipeline::execute_request_pipeline;
pub use proxy::{LocalProxyServer, RunningProxyHandle};
pub use runner::{
    load_data_rows, render_junit_xml, CollectionRunOptions, CollectionRunSummary, CollectionRunner,
    RequestRunResult,
};
