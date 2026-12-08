#![forbid(unsafe_code)]

//! # kestrel-script
//!
//! Pure-Rust sandboxed JavaScript execution engine built on `boa_engine` with
//! Postman-compatible `pm.*` API (`pm.test`, `pm.expect`, `pm.environment`,
//! `pm.collectionVariables`, `pm.globals`, `pm.variables`, `pm.request`, `pm.response`).

pub mod runtime;

pub use runtime::BoaScriptEngine;
