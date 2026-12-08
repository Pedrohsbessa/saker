use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;

use kestrel_grpc::{DynamicGrpcClient, GrpcStreamHub};
use kestrel_http::{OAuth2PkceManager, ReqwestHttpExecutor};
use kestrel_realtime::{SseHub, WebSocketHub};
use kestrel_runner::{RunningMockHandle, RunningProxyHandle};
use kestrel_script::BoaScriptEngine;
use kestrel_storage::{EncryptedFileVault, FsWorkspaceRepository, JsonlHistoryStore};

pub struct ActiveWorkspaceState {
    pub repo: FsWorkspaceRepository,
    pub vault: EncryptedFileVault,
    pub history: JsonlHistoryStore,
}

impl ActiveWorkspaceState {
    pub fn open(root: PathBuf) -> Self {
        let repo = FsWorkspaceRepository::new(&root);
        let vault = EncryptedFileVault::new(&root);
        let history = JsonlHistoryStore::new(&root);
        Self {
            repo,
            vault,
            history,
        }
    }
}

pub struct AppState {
    pub workspace: Mutex<Option<ActiveWorkspaceState>>,
    pub http: Arc<ReqwestHttpExecutor>,
    pub scripts: Arc<BoaScriptEngine>,
    pub grpc: Arc<DynamicGrpcClient>,
    pub grpc_hub: GrpcStreamHub,
    pub ws_hub: WebSocketHub,
    pub sse_hub: SseHub,
    pub oauth_pkce: OAuth2PkceManager,
    pub mock_handle: Mutex<Option<RunningMockHandle>>,
    pub proxy_handle: Mutex<Option<RunningProxyHandle>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            workspace: Mutex::new(None),
            http: Arc::new(ReqwestHttpExecutor::new()),
            scripts: Arc::new(BoaScriptEngine::default()),
            grpc: Arc::new(DynamicGrpcClient::new()),
            grpc_hub: GrpcStreamHub::new(),
            ws_hub: WebSocketHub::new(),
            sse_hub: SseHub::new(),
            oauth_pkce: OAuth2PkceManager::new(),
            mock_handle: Mutex::new(None),
            proxy_handle: Mutex::new(None),
        }
    }
}
