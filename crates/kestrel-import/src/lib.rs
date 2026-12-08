#![forbid(unsafe_code)]

//! # kestrel-import
//!
//! Zero-friction migration from Postman v2.1, OpenAPI 3.0/3.1, and cURL,
//! plus multi-language HTTP snippet code generation.

pub mod codegen;
pub mod curl;
pub mod openapi;
pub mod postman;

pub use codegen::{generate_snippet, CodegenTarget};
pub use curl::parse_curl;
pub use openapi::import_openapi;
pub use postman::{
    export_postman_collection, import_postman_collection, import_postman_environment,
};
