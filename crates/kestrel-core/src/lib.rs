#![forbid(unsafe_code)]

//! # kestrel-core
//!
//! Pure domain layer for Kestrel API Studio.
//! Contains zero UI, CLI, HTTP transport, or filesystem coupling.

pub mod assertions;
pub mod diff;
pub mod domain;
pub mod error;
pub mod interpolation;
pub mod ports;

pub use error::{KestrelError, Result};
