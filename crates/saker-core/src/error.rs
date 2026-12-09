use serde::{Deserialize, Serialize};
use thiserror::Error;

pub type Result<T> = std::result::Result<T, SakerError>;

/// Standardized domain error codes across CLI, Desktop IPC, and Runners.
#[derive(Debug, Error)]
pub enum SakerError {
    #[error("invalid input: {0}")]
    Validation(String),

    #[error("resource not found: {0}")]
    NotFound(String),

    #[error("storage error: {0}")]
    Storage(String),

    #[error("path traversal rejected: {0}")]
    PathTraversal(String),

    #[error("vault is locked; unlock with master password first")]
    VaultLocked,

    #[error("vault cryptographic error: {0}")]
    VaultCrypto(String),

    #[error("variable interpolation error: {0}")]
    Interpolation(String),

    #[error("network/http error: {0}")]
    Http(String),

    #[error("request timed out after {0}ms")]
    Timeout(u64),

    #[error("realtime protocol error: {0}")]
    Realtime(String),

    #[error("gRPC error: {0}")]
    Grpc(String),

    #[error("script execution error: {0}")]
    Script(String),

    #[error("import/export error: {0}")]
    ImportExport(String),

    #[error("mock server error: {0}")]
    MockServer(String),

    #[error("serialization error: {0}")]
    Serialization(String),

    #[error("internal error: {0}")]
    Internal(String),
}

/// Serializable error payload returned over Tauri IPC and CLI JSON output.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
}

impl From<&SakerError> for ErrorPayload {
    fn from(err: &SakerError) -> Self {
        let code = match err {
            SakerError::Validation(_) => "VALIDATION_ERROR",
            SakerError::NotFound(_) => "NOT_FOUND",
            SakerError::Storage(_) => "STORAGE_ERROR",
            SakerError::PathTraversal(_) => "SECURITY_PATH_TRAVERSAL",
            SakerError::VaultLocked => "VAULT_LOCKED",
            SakerError::VaultCrypto(_) => "VAULT_CRYPTO_ERROR",
            SakerError::Interpolation(_) => "INTERPOLATION_ERROR",
            SakerError::Http(_) => "HTTP_ERROR",
            SakerError::Timeout(_) => "TIMEOUT",
            SakerError::Realtime(_) => "REALTIME_ERROR",
            SakerError::Grpc(_) => "GRPC_ERROR",
            SakerError::Script(_) => "SCRIPT_ERROR",
            SakerError::ImportExport(_) => "IMPORT_EXPORT_ERROR",
            SakerError::MockServer(_) => "MOCK_SERVER_ERROR",
            SakerError::Serialization(_) => "SERIALIZATION_ERROR",
            SakerError::Internal(_) => "INTERNAL_ERROR",
        };
        Self {
            code: code.to_string(),
            message: err.to_string(),
        }
    }
}
