#![forbid(unsafe_code)]

//! # kestrel-grpc
//!
//! Dynamic gRPC client powered by `protox` + `prost-reflect` + `tonic`:
//! - **gRPC Server Reflection (`v1` & `v1alpha`)** with zero local `.proto` required
//! - Pure-Rust `.proto` compilation in memory (zero `protoc` binary required)
//! - Full support for **Unary, Server Streaming, Client Streaming, and Bidirectional Streaming**
//! - Interactive live streaming hub (`GrpcStreamHub`)

pub mod client;
pub mod proto;
pub mod reflection;

pub use client::{DynamicGrpcClient, GrpcStreamHub};
pub use proto::{compile_proto_pool, inspect_proto_file, list_services};
pub use reflection::{reflect_descriptor_pool, reflect_services};
