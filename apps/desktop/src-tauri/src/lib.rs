mod commands;
mod state;

use state::AppState;
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            // Bridge realtime WebSocket & SSE broadcast hubs to Tauri frontend events.
            let state = app.state::<AppState>();

            let mut ws_rx = state.ws_hub.subscribe();
            let ws_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(ev) = ws_rx.recv().await {
                    let _ = ws_handle.emit("kestrel://ws-event", &ev);
                }
            });

            let mut sse_rx = state.sse_hub.subscribe();
            let sse_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(ev) = sse_rx.recv().await {
                    let _ = sse_handle.emit("kestrel://sse-event", &ev);
                }
            });

            let mut grpc_rx = state.grpc_hub.subscribe();
            let grpc_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(ev) = grpc_rx.recv().await {
                    let _ = grpc_handle.emit("kestrel://grpc-event", &ev);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::workspace_open,
            commands::workspace_open_default,
            commands::workspace_init,
            commands::workspace_save_collection,
            commands::workspace_save_request,
            commands::workspace_delete_request,
            commands::workspace_save_environment,
            commands::workspace_set_active_env,
            commands::vault_status,
            commands::vault_unlock,
            commands::vault_lock,
            commands::vault_set_secret,
            commands::vault_delete_secret,
            commands::http_execute,
            commands::ws_connect,
            commands::ws_send,
            commands::ws_disconnect,
            commands::sse_connect,
            commands::sse_disconnect,
            commands::grpc_inspect_proto,
            commands::grpc_reflect,
            commands::grpc_invoke,
            commands::grpc_stream_start,
            commands::grpc_stream_send,
            commands::grpc_stream_finish,
            commands::grpc_stream_cancel,
            commands::runner_execute,
            commands::load_test_run,
            commands::mock_start,
            commands::mock_stop,
            commands::mock_status,
            commands::import_payload,
            commands::import_file,
            commands::export_postman,
            commands::generate_code_snippet,
            commands::diff_responses,
            commands::history_list,
            commands::history_clear,
            commands::oauth_pkce_start,
            commands::oauth_pkce_wait,
            commands::oauth_pkce_cancel,
            commands::oauth_refresh_token,
            commands::proxy_start,
            commands::proxy_stop,
            commands::proxy_status,
            commands::proxy_list_captures,
            commands::proxy_clear_captures,
            commands::proxy_save_capture,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kestrel desktop application");
}
