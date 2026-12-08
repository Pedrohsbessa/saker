#![forbid(unsafe_code)]

//! # kestrel-realtime
//!
//! Real-time streaming protocol adapters for WebSockets (`tokio-tungstenite`)
//! and Server-Sent Events (`reqwest` WHATWG parser).

pub mod sse;
pub mod websocket;

pub use sse::SseHub;
pub use websocket::WebSocketHub;
