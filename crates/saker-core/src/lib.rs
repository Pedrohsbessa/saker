#![forbid(unsafe_code)]

//! # saker-core
//!
//! Pure domain layer for Saker API Studio.
//! Contains zero UI, CLI, HTTP transport, or filesystem coupling.

pub mod assertions;
pub mod diff;
pub mod domain;
pub mod error;
pub mod interpolation;
pub mod ports;

pub use error::{SakerError, Result};
