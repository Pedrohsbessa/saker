use async_trait::async_trait;
use indexmap::IndexMap;

use crate::domain::{
    Collection, Environment, HistoryEntry, HttpRequestSpec, HttpResponseData, SavedRequest,
    ScriptContextInput, ScriptExecutionResult, Workspace,
};
use crate::error::Result;

/// Output Port: Workspace & Git-friendly file persistence.
#[async_trait]
pub trait WorkspaceRepository: Send + Sync {
    async fn load_workspace(&self) -> Result<Workspace>;
    async fn save_collection(&self, collection: &Collection) -> Result<()>;
    async fn delete_collection(&self, collection_slug: &str) -> Result<()>;
    async fn create_folder(&self, collection_slug: &str, folder_path: &str) -> Result<()>;
    async fn rename_folder(
        &self,
        collection_slug: &str,
        old_folder_path: &str,
        new_folder_path: &str,
    ) -> Result<()>;
    async fn delete_folder(&self, collection_slug: &str, folder_path: &str) -> Result<()>;
    async fn save_request(&self, collection_slug: &str, request: &SavedRequest) -> Result<String>;
    async fn move_request(
        &self,
        from_collection: &str,
        request_id: &str,
        to_collection: &str,
        to_folder: Option<String>,
    ) -> Result<String>;
    async fn delete_request(&self, collection_slug: &str, request_id: &str) -> Result<()>;
    async fn save_environment(&self, env: &Environment) -> Result<()>;
    async fn delete_environment(&self, env_name: &str) -> Result<()>;
    async fn set_active_environment(&self, env_name: Option<String>) -> Result<()>;
}

/// Output Port: Local encrypted secret storage (never committed to Git).
pub trait SecretVault: Send + Sync {
    fn is_unlocked(&self) -> bool;
    fn unlock(&mut self, passphrase: &str) -> Result<()>;
    fn lock(&mut self);
    fn list_keys(&self) -> Result<Vec<String>>;
    fn get_all(&self) -> Result<IndexMap<String, String>>;
    fn set_secret(&mut self, key: &str, value: &str) -> Result<()>;
    fn delete_secret(&mut self, key: &str) -> Result<()>;
}

/// Output Port: HTTP / GraphQL execution engine.
#[async_trait]
pub trait HttpExecutor: Send + Sync {
    async fn execute(&self, request: &HttpRequestSpec) -> Result<HttpResponseData>;
}

/// Output Port: Sandboxed scripting runtime (Boa JS `pm.*`).
pub trait ScriptEngine: Send + Sync {
    fn run_script(&self, script: &str, ctx: &ScriptContextInput) -> Result<ScriptExecutionResult>;
}

/// Output Port: Request execution history storage.
pub trait HistoryStore: Send + Sync {
    fn append(&self, entry: &HistoryEntry) -> Result<()>;
    fn list(&self, limit: usize) -> Result<Vec<HistoryEntry>>;
    fn clear(&self) -> Result<()>;
}
