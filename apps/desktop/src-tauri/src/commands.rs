use chrono::Utc;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::state::{ActiveWorkspaceState, AppState};
use kestrel_core::diff::{diff_payloads, DiffReport};
use kestrel_core::domain::{
    CapturedExchange, Collection, Environment, ExecutionOutcome, GrpcRequestSpec,
    GrpcResponseData, GrpcServiceInfo, HistoryEntry, HttpRequestSpec, LoadTestConfig,
    LoadTestSummary, MockServerConfig, OAuth2PkceConfig, OAuth2PkceStartInfo, OAuth2TokenResult,
    ProxyConfig, SavedRequest, SseRequestSpec, Workspace, WsRequestSpec,
};
use kestrel_core::error::{ErrorPayload, KestrelError};
use kestrel_core::interpolation::VariableScope;
use kestrel_core::ports::{HistoryStore, SecretVault, WorkspaceRepository};
use kestrel_grpc::{inspect_proto_file, reflect_services};
use kestrel_http::{refresh_oauth2_token, validate_external_browser_url};
use tokio::sync::broadcast::error::RecvError;
use kestrel_import::{
    export_postman_collection, generate_snippet, import_openapi, import_postman_collection,
    import_postman_environment, parse_curl, CodegenTarget,
};
use kestrel_runner::{
    execute_request_pipeline, run_load_test, CollectionRunOptions, CollectionRunSummary,
    CollectionRunner, LocalMockServer, LocalProxyServer,
};
use kestrel_storage::FsWorkspaceRepository;

type IpcResult<T> = std::result::Result<T, ErrorPayload>;

fn err_payload(e: KestrelError) -> ErrorPayload {
    ErrorPayload::from(&e)
}

#[derive(Debug, Serialize)]
pub struct VaultStatusDto {
    pub exists: bool,
    pub unlocked: bool,
    pub keys: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct MockStatusDto {
    pub running: bool,
    pub base_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ProxyStatusDto {
    pub running: bool,
    pub proxy_url: Option<String>,
    pub target_base_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ExecuteRequestArgs {
    pub request: SavedRequest,
    pub collection_id: Option<String>,
    pub environment_name: Option<String>,
    #[serde(default)]
    pub local_vars: IndexMap<String, String>,
}

#[derive(Debug, Deserialize)]
pub struct RunCollectionArgs {
    pub collection_slug: String,
    pub environment_name: Option<String>,
    pub options: CollectionRunOptions,
}

#[derive(Debug, Deserialize)]
pub struct ImportPayloadArgs {
    pub format: String,
    pub raw_content: String,
    pub target_collection: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ImportFileArgs {
    pub format: String,
    pub file_path: String,
    pub target_collection: Option<String>,
}

#[tauri::command]
pub async fn workspace_open(root_path: String, state: State<'_, AppState>) -> IpcResult<Workspace> {
    let path = PathBuf::from(root_path.trim());
    if !path.is_dir() {
        return Err(err_payload(KestrelError::NotFound(format!(
            "Workspace folder does not exist: {}",
            path.display()
        ))));
    }

    // If the chosen folder does not have a kestrel.toml yet, initialize it smoothly
    if !path.join("kestrel.toml").exists() {
        let folder_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Kestrel Workspace");
        FsWorkspaceRepository::init_workspace(&path, folder_name).map_err(err_payload)?;
    }

    let active = ActiveWorkspaceState::open(path);
    let ws = active.repo.load_workspace().await.map_err(err_payload)?;
    *state.workspace.lock().await = Some(active);
    Ok(ws)
}

#[tauri::command]
pub async fn workspace_open_default(
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| err_payload(KestrelError::Storage(format!("resolve app data dir: {e}"))))?;
    let default_ws = base_dir.join("default-workspace");

    if !default_ws.join("kestrel.toml").exists() {
        FsWorkspaceRepository::init_workspace(&default_ws, "My Kestrel Workspace")
            .map_err(err_payload)?;
        let repo = FsWorkspaceRepository::new(&default_ws);
        let starter_req = SavedRequest::new_http(
            "Sample GET Request",
            HttpRequestSpec {
                method: kestrel_core::domain::HttpMethod::Get,
                url: "https://httpbin.org/get".into(),
                ..Default::default()
            },
        );
        let _ = repo.save_request("getting-started", &starter_req).await;
    }

    let active = ActiveWorkspaceState::open(default_ws);
    let ws = active.repo.load_workspace().await.map_err(err_payload)?;
    *state.workspace.lock().await = Some(active);
    Ok(ws)
}

#[tauri::command]
pub async fn workspace_init(
    root_path: String,
    name: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    FsWorkspaceRepository::init_workspace(&root_path, &name).map_err(err_payload)?;
    let active = ActiveWorkspaceState::open(PathBuf::from(root_path));
    let ws = active.repo.load_workspace().await.map_err(err_payload)?;
    *state.workspace.lock().await = Some(active);
    Ok(ws)
}

#[tauri::command]
pub async fn workspace_save_collection(
    collection: Collection,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .save_collection(&collection)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_delete_collection(
    collection_slug: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .delete_collection(&collection_slug)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_create_folder(
    collection_slug: String,
    folder_path: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .create_folder(&collection_slug, &folder_path)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_rename_folder(
    collection_slug: String,
    old_folder_path: String,
    new_folder_path: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .rename_folder(&collection_slug, &old_folder_path, &new_folder_path)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_delete_folder(
    collection_slug: String,
    folder_path: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .delete_folder(&collection_slug, &folder_path)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_move_request(
    from_collection: String,
    request_id: String,
    to_collection: String,
    to_folder: Option<String>,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .move_request(&from_collection, &request_id, &to_collection, to_folder)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_save_request(
    collection_slug: String,
    request: SavedRequest,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .save_request(&collection_slug, &request)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_delete_request(
    collection_slug: String,
    request_id: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .delete_request(&collection_slug, &request_id)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_save_environment(
    environment: Environment,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .save_environment(&environment)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn workspace_delete_environment(
    env_name: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .delete_environment(&env_name)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn open_external_url(url: String) -> IpcResult<()> {
    let safe_url = validate_external_browser_url(&url).map_err(err_payload)?;
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(&safe_url).status();
    #[cfg(target_os = "linux")]
    let status = std::process::Command::new("xdg-open")
        .arg(&safe_url)
        .status();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &safe_url])
        .status();

    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => Err(err_payload(KestrelError::Http(format!(
            "system browser launcher exited with status {s}"
        )))),
        Err(e) => Err(err_payload(KestrelError::Http(format!(
            "failed launching system browser: {e}"
        )))),
    }
}

#[tauri::command]
pub async fn workspace_set_active_env(
    env_name: Option<String>,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active
        .repo
        .set_active_environment(env_name)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn vault_status(state: State<'_, AppState>) -> IpcResult<VaultStatusDto> {
    let guard = state.workspace.lock().await;
    let Some(active) = guard.as_ref() else {
        return Ok(VaultStatusDto {
            exists: false,
            unlocked: false,
            keys: Vec::new(),
        });
    };
    let unlocked = active.vault.is_unlocked();
    let keys = if unlocked {
        active.vault.list_keys().unwrap_or_default()
    } else {
        Vec::new()
    };
    Ok(VaultStatusDto {
        exists: active.vault.exists(),
        unlocked,
        keys,
    })
}

#[tauri::command]
pub async fn vault_unlock(
    passphrase: String,
    state: State<'_, AppState>,
) -> IpcResult<VaultStatusDto> {
    let mut guard = state.workspace.lock().await;
    let active = guard
        .as_mut()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active.vault.unlock(&passphrase).map_err(err_payload)?;
    let keys = active.vault.list_keys().map_err(err_payload)?;
    Ok(VaultStatusDto {
        exists: true,
        unlocked: true,
        keys,
    })
}

#[tauri::command]
pub async fn vault_lock(state: State<'_, AppState>) -> IpcResult<VaultStatusDto> {
    let mut guard = state.workspace.lock().await;
    if let Some(active) = guard.as_mut() {
        active.vault.lock();
        return Ok(VaultStatusDto {
            exists: active.vault.exists(),
            unlocked: false,
            keys: Vec::new(),
        });
    }
    Ok(VaultStatusDto {
        exists: false,
        unlocked: false,
        keys: Vec::new(),
    })
}

#[tauri::command]
pub async fn vault_set_secret(
    key: String,
    value: String,
    state: State<'_, AppState>,
) -> IpcResult<Vec<String>> {
    let mut guard = state.workspace.lock().await;
    let active = guard
        .as_mut()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active.vault.set_secret(&key, &value).map_err(err_payload)?;
    active.vault.list_keys().map_err(err_payload)
}

#[tauri::command]
pub async fn vault_delete_secret(
    key: String,
    state: State<'_, AppState>,
) -> IpcResult<Vec<String>> {
    let mut guard = state.workspace.lock().await;
    let active = guard
        .as_mut()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    active.vault.delete_secret(&key).map_err(err_payload)?;
    active.vault.list_keys().map_err(err_payload)
}

#[tauri::command]
pub async fn http_execute(
    args: ExecuteRequestArgs,
    state: State<'_, AppState>,
) -> IpcResult<ExecutionOutcome> {
    let mut scope = VariableScope {
        local: args.local_vars,
        ..Default::default()
    };
    let mut parent_collection: Option<Collection> = None;

    {
        let guard = state.workspace.lock().await;
        if let Some(active) = guard.as_ref() {
            if let Ok(ws) = active.repo.load_workspace().await {
                for g in &ws.manifest.globals {
                    if g.enabled && !g.secret {
                        scope.globals.insert(g.key.clone(), g.value.clone());
                    }
                }
                let env_name = args
                    .environment_name
                    .clone()
                    .or(ws.manifest.active_environment.clone());
                if let Some(name) = env_name {
                    if let Some(env) = ws.environments.iter().find(|e| e.name == name) {
                        for v in &env.variables {
                            if v.enabled && !v.secret {
                                scope.environment.insert(v.key.clone(), v.value.clone());
                            }
                        }
                    }
                }
                if let Some(col_id) = &args.collection_id {
                    if let Some(col) = ws.collections.iter().find(|c| &c.id == col_id) {
                        for v in &col.variables {
                            if v.enabled && !v.secret {
                                scope.collection.insert(v.key.clone(), v.value.clone());
                            }
                        }
                        parent_collection = Some(col.clone());
                    }
                }
            }
            if active.vault.is_unlocked() {
                if let Ok(secrets) = active.vault.get_all() {
                    scope.secrets = secrets;
                }
            }
        }
    }

    let outcome = execute_request_pipeline(
        &args.request,
        parent_collection.as_ref(),
        &mut scope,
        state.http.as_ref(),
        state.scripts.as_ref(),
    )
    .await
    .map_err(err_payload)?;

    // Record redacted history entry & persist non-secret pm.environment.set() updates
    {
        let guard = state.workspace.lock().await;
        if let Some(active) = guard.as_ref() {
            if !outcome.env_updates.is_empty() {
                if let Ok(ws) = active.repo.load_workspace().await {
                    let target_env_name = args
                        .environment_name
                        .clone()
                        .or(ws.manifest.active_environment.clone());
                    if let Some(env_name) = target_env_name {
                        if let Some(mut env) =
                            ws.environments.into_iter().find(|e| e.name == env_name)
                        {
                            for (k, v_opt) in &outcome.env_updates {
                                match v_opt {
                                    Some(val) => {
                                        if let Some(existing) =
                                            env.variables.iter_mut().find(|v| v.key == *k)
                                        {
                                            if !existing.secret {
                                                existing.value = val.clone();
                                                existing.enabled = true;
                                            }
                                        } else {
                                            env.variables.push(
                                                kestrel_core::domain::Variable::new(
                                                    k.clone(),
                                                    val.clone(),
                                                ),
                                            );
                                        }
                                    }
                                    None => {
                                        env.variables.retain(|v| v.key != *k);
                                    }
                                }
                            }
                            let _ = active.repo.save_environment(&env).await;
                        }
                    }
                }
            }

            let preview_raw: String = outcome.response.body_text.chars().take(8192).collect();
            let entry = HistoryEntry {
                id: Uuid::new_v4().to_string(),
                timestamp: Utc::now(),
                protocol: args.request.protocol.clone(),
                method: outcome.resolved_method.clone(),
                url: outcome.resolved_url.clone(),
                request_id: Some(args.request.id.clone()),
                request_name: Some(args.request.name.clone()),
                status: outcome.response.status,
                duration_ms: outcome.response.timings.total_ms,
                size_bytes: outcome.response.size.body_bytes,
                passed: outcome.passed,
                response_preview: scope.redact(&preview_raw),
            };
            let _ = active.history.append(&entry);
        }
    }

    Ok(outcome)
}

#[tauri::command]
pub async fn ws_connect(spec: WsRequestSpec, state: State<'_, AppState>) -> IpcResult<String> {
    state.ws_hub.connect(&spec).await.map_err(err_payload)
}

#[tauri::command]
pub async fn ws_send(
    session_id: String,
    payload: String,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    state
        .ws_hub
        .send_text(&session_id, &payload)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn ws_disconnect(session_id: String, state: State<'_, AppState>) -> IpcResult<()> {
    state
        .ws_hub
        .disconnect(&session_id)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn sse_connect(spec: SseRequestSpec, state: State<'_, AppState>) -> IpcResult<String> {
    state.sse_hub.connect(&spec).await.map_err(err_payload)
}

#[tauri::command]
pub async fn sse_disconnect(session_id: String, state: State<'_, AppState>) -> IpcResult<()> {
    state
        .sse_hub
        .disconnect(&session_id)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_inspect_proto(
    proto_file: String,
    import_paths: Vec<String>,
) -> IpcResult<Vec<GrpcServiceInfo>> {
    inspect_proto_file(&proto_file, &import_paths).map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_reflect(
    endpoint: String,
    metadata: Vec<kestrel_core::domain::KeyValue>,
    timeout_ms: Option<u64>,
) -> IpcResult<Vec<GrpcServiceInfo>> {
    reflect_services(&endpoint, &metadata, timeout_ms.unwrap_or(10_000))
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_invoke(
    spec: GrpcRequestSpec,
    state: State<'_, AppState>,
) -> IpcResult<GrpcResponseData> {
    state.grpc.invoke(&spec).await.map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_stream_start(
    spec: GrpcRequestSpec,
    state: State<'_, AppState>,
) -> IpcResult<String> {
    state.grpc_hub.start_stream(spec).await.map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_stream_send(
    session_id: String,
    payload_json: String,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    state
        .grpc_hub
        .send_message(&session_id, &payload_json)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_stream_finish(
    session_id: String,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    state
        .grpc_hub
        .finish_sending(&session_id)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn grpc_stream_cancel(
    session_id: String,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    state
        .grpc_hub
        .cancel_stream(&session_id)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn runner_execute(
    args: RunCollectionArgs,
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<CollectionRunSummary> {
    let (collection, scope) = {
        let guard = state.workspace.lock().await;
        let active = guard
            .as_ref()
            .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
        let ws = active.repo.load_workspace().await.map_err(err_payload)?;
        let col = ws
            .collections
            .into_iter()
            .find(|c| c.slug == args.collection_slug || c.name == args.collection_slug)
            .ok_or_else(|| {
                err_payload(KestrelError::NotFound(format!(
                    "collection '{}' not found",
                    args.collection_slug
                )))
            })?;
        let mut scope = VariableScope::default();
        for g in &ws.manifest.globals {
            if g.enabled && !g.secret {
                scope.globals.insert(g.key.clone(), g.value.clone());
            }
        }
        let env_name = args
            .environment_name
            .or(ws.manifest.active_environment);
        if let Some(name) = env_name {
            if let Some(env) = ws.environments.iter().find(|e| e.name == name) {
                for v in &env.variables {
                    if v.enabled && !v.secret {
                        scope.environment.insert(v.key.clone(), v.value.clone());
                    }
                }
            }
        }
        if active.vault.is_unlocked() {
            if let Ok(secrets) = active.vault.get_all() {
                scope.secrets = secrets;
            }
        }
        (col, scope)
    };

    let runner = CollectionRunner::new(state.http.as_ref(), state.scripts.as_ref());
    runner
        .run(&collection, &scope, &args.options, |step| {
            let _ = app.emit("kestrel://runner-step", step);
        })
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn load_test_run(
    config: LoadTestConfig,
    state: State<'_, AppState>,
) -> IpcResult<LoadTestSummary> {
    run_load_test(&config, state.http.clone())
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn mock_start(
    config: MockServerConfig,
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<MockStatusDto> {
    let mut guard = state.mock_handle.lock().await;
    if let Some(prev) = guard.take() {
        prev.stop();
    }
    let handle = LocalMockServer::start(config).await.map_err(err_payload)?;
    let base_url = handle.base_url();
    let mut rx = handle.subscribe_hits();
    tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(hit) => {
                    let _ = app.emit("kestrel://mock-hit", &hit);
                }
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => break,
            }
        }
    });
    *guard = Some(handle);
    Ok(MockStatusDto {
        running: true,
        base_url: Some(base_url),
    })
}

#[tauri::command]
pub async fn mock_stop(state: State<'_, AppState>) -> IpcResult<MockStatusDto> {
    let mut guard = state.mock_handle.lock().await;
    if let Some(handle) = guard.take() {
        handle.stop();
    }
    Ok(MockStatusDto {
        running: false,
        base_url: None,
    })
}

#[tauri::command]
pub async fn mock_status(state: State<'_, AppState>) -> IpcResult<MockStatusDto> {
    let guard = state.mock_handle.lock().await;
    Ok(match guard.as_ref() {
        Some(h) => MockStatusDto {
            running: true,
            base_url: Some(h.base_url()),
        },
        None => MockStatusDto {
            running: false,
            base_url: None,
        },
    })
}

#[tauri::command]
pub async fn import_payload(
    args: ImportPayloadArgs,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;

    match args.format.as_str() {
        "postman" => {
            let col = import_postman_collection(&args.raw_content).map_err(err_payload)?;
            active.repo.save_collection(&col).await.map_err(err_payload)?;
        }
        "postman_env" => {
            let env = import_postman_environment(&args.raw_content).map_err(err_payload)?;
            active
                .repo
                .save_environment(&env)
                .await
                .map_err(err_payload)?;
        }
        "openapi" => {
            let col = import_openapi(&args.raw_content).map_err(err_payload)?;
            active.repo.save_collection(&col).await.map_err(err_payload)?;
        }
        "curl" => {
            let req = parse_curl(&args.raw_content).map_err(err_payload)?;
            let col_slug = args
                .target_collection
                .unwrap_or_else(|| "imported".to_string());
            active
                .repo
                .save_request(&col_slug, &req)
                .await
                .map_err(err_payload)?;
        }
        other => {
            return Err(err_payload(KestrelError::Validation(format!(
                "unsupported import format '{other}'"
            ))));
        }
    }

    active.repo.load_workspace().await.map_err(err_payload)
}

#[tauri::command]
pub async fn import_file(
    args: ImportFileArgs,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let path = Path::new(&args.file_path);
    if !path.is_file() {
        return Err(err_payload(KestrelError::NotFound(format!(
            "Import file not found: {}",
            path.display()
        ))));
    }
    let meta = std::fs::metadata(path)
        .map_err(|e| err_payload(KestrelError::Storage(format!("stat import file: {e}"))))?;
    if meta.len() > 10 * 1024 * 1024 {
        return Err(err_payload(KestrelError::Validation(
            "Import file exceeds 10 MB safety limit".into(),
        )));
    }
    let raw_content = std::fs::read_to_string(path)
        .map_err(|e| err_payload(KestrelError::Storage(format!("read import file: {e}"))))?;
    import_payload(
        ImportPayloadArgs {
            format: args.format,
            raw_content,
            target_collection: args.target_collection,
        },
        state,
    )
    .await
}

#[tauri::command]
pub async fn export_postman(
    collection_slug: String,
    state: State<'_, AppState>,
) -> IpcResult<String> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    let ws = active.repo.load_workspace().await.map_err(err_payload)?;
    let col = ws
        .collections
        .iter()
        .find(|c| c.slug == collection_slug || c.name == collection_slug)
        .ok_or_else(|| err_payload(KestrelError::NotFound("collection not found".into())))?;
    export_postman_collection(col).map_err(err_payload)
}

#[tauri::command]
pub fn generate_code_snippet(spec: HttpRequestSpec, target: CodegenTarget) -> String {
    generate_snippet(&spec, target)
}

#[tauri::command]
pub fn diff_responses(left: String, right: String) -> DiffReport {
    diff_payloads(&left, &right)
}

#[tauri::command]
pub async fn history_list(limit: usize, state: State<'_, AppState>) -> IpcResult<Vec<HistoryEntry>> {
    let guard = state.workspace.lock().await;
    let Some(active) = guard.as_ref() else {
        return Ok(Vec::new());
    };
    active.history.list(limit).map_err(err_payload)
}

#[tauri::command]
pub async fn history_clear(state: State<'_, AppState>) -> IpcResult<()> {
    let guard = state.workspace.lock().await;
    if let Some(active) = guard.as_ref() {
        active.history.clear().map_err(err_payload)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn oauth_pkce_start(
    config: OAuth2PkceConfig,
    state: State<'_, AppState>,
) -> IpcResult<OAuth2PkceStartInfo> {
    state.oauth_pkce.start_flow(config).await.map_err(err_payload)
}

#[tauri::command]
pub async fn oauth_pkce_wait(
    session_id: String,
    state: State<'_, AppState>,
) -> IpcResult<OAuth2TokenResult> {
    state
        .oauth_pkce
        .wait_for_token(&session_id)
        .await
        .map_err(err_payload)
}

#[tauri::command]
pub async fn oauth_pkce_cancel(session_id: String, state: State<'_, AppState>) -> IpcResult<()> {
    state.oauth_pkce.cancel_flow(&session_id).await;
    Ok(())
}

#[tauri::command]
pub async fn oauth_refresh_token(
    token_url: String,
    client_id: String,
    client_secret: Option<String>,
    refresh_token: String,
) -> IpcResult<OAuth2TokenResult> {
    refresh_oauth2_token(
        &token_url,
        &client_id,
        client_secret.as_deref(),
        &refresh_token,
    )
    .await
    .map_err(err_payload)
}

#[tauri::command]
pub async fn proxy_start(
    config: ProxyConfig,
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<ProxyStatusDto> {
    let mut guard = state.proxy_handle.lock().await;
    if let Some(prev) = guard.take() {
        prev.stop();
    }
    let handle = LocalProxyServer::start(config).await.map_err(err_payload)?;
    let proxy_url = handle.proxy_url();
    let target_base_url = handle.target_base_url.clone();
    let mut rx = handle.subscribe_captures();
    tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(cap) => {
                    let _ = app.emit("kestrel://proxy-capture", &cap);
                }
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => break,
            }
        }
    });
    *guard = Some(handle);
    Ok(ProxyStatusDto {
        running: true,
        proxy_url: Some(proxy_url),
        target_base_url,
    })
}

#[tauri::command]
pub async fn proxy_stop(state: State<'_, AppState>) -> IpcResult<ProxyStatusDto> {
    let mut guard = state.proxy_handle.lock().await;
    if let Some(handle) = guard.take() {
        handle.stop();
    }
    Ok(ProxyStatusDto {
        running: false,
        proxy_url: None,
        target_base_url: None,
    })
}

#[tauri::command]
pub async fn proxy_status(state: State<'_, AppState>) -> IpcResult<ProxyStatusDto> {
    let guard = state.proxy_handle.lock().await;
    Ok(match guard.as_ref() {
        Some(h) => ProxyStatusDto {
            running: true,
            proxy_url: Some(h.proxy_url()),
            target_base_url: h.target_base_url.clone(),
        },
        None => ProxyStatusDto {
            running: false,
            proxy_url: None,
            target_base_url: None,
        },
    })
}

#[tauri::command]
pub async fn proxy_list_captures(state: State<'_, AppState>) -> IpcResult<Vec<CapturedExchange>> {
    let guard = state.proxy_handle.lock().await;
    if let Some(h) = guard.as_ref() {
        Ok(h.list_captures().await)
    } else {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn proxy_clear_captures(state: State<'_, AppState>) -> IpcResult<()> {
    let guard = state.proxy_handle.lock().await;
    if let Some(h) = guard.as_ref() {
        h.clear_captures().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn proxy_save_capture(
    capture: CapturedExchange,
    collection_slug: String,
    state: State<'_, AppState>,
) -> IpcResult<Workspace> {
    let guard = state.workspace.lock().await;
    let active = guard
        .as_ref()
        .ok_or_else(|| err_payload(KestrelError::Validation("no workspace open".into())))?;
    let req = capture.to_saved_request();
    active
        .repo
        .save_request(&collection_slug, &req)
        .await
        .map_err(err_payload)?;
    active.repo.load_workspace().await.map_err(err_payload)
}
