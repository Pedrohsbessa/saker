#![forbid(unsafe_code)]

//! # kestrel-storage
//!
//! Local-first, Git-friendly `.toml` persistence for Kestrel workspaces,
//! plus an encrypted `.kestrel.vault` secret manager (AES-256-GCM + Argon2id).

pub mod fs_workspace;
pub mod history;
pub mod vault;

pub use fs_workspace::{slugify, FsWorkspaceRepository};
pub use history::JsonlHistoryStore;
pub use vault::EncryptedFileVault;
