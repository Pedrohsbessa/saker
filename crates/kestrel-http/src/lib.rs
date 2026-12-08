#![forbid(unsafe_code)]

//! # kestrel-http
//!
//! HTTP/REST, GraphQL & OAuth 2.0 PKCE (`S256`) execution engine with persistent cookie jar,
//! OAuth2 Client Credentials, Authorization Code PKCE loopback flow, multipart uploads, and timing metrics.

pub mod auth;
pub mod client;
pub mod oauth_pkce;

pub use client::ReqwestHttpExecutor;
pub use oauth_pkce::{
    generate_pkce_pair, refresh_oauth2_token, validate_external_browser_url, OAuth2PkceManager,
    PkcePair,
};
