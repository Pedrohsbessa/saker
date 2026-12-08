import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openNativeDialog } from "@tauri-apps/plugin-dialog";
import type {
  CapturedExchange,
  CodegenTarget,
  Collection,
  CollectionRunSummary,
  DiffReport,
  Environment,
  ExecutionOutcome,
  GrpcRequestSpec,
  GrpcResponseData,
  GrpcServiceInfo,
  GrpcStreamEvent,
  HistoryEntry,
  HttpRequestSpec,
  LoadTestConfig,
  LoadTestSummary,
  MockHitLog,
  MockServerConfig,
  MockStatusDto,
  OAuth2PkceConfig,
  OAuth2PkceStartInfo,
  OAuth2TokenResult,
  ProxyConfig,
  ProxyStatusDto,
  RequestRunResult,
  SavedRequest,
  SseEvent,
  SseRequestSpec,
  VaultStatusDto,
  Workspace,
  WsEvent,
  WsRequestSpec,
} from "./types";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>)
  );
}

export function createStarterWorkspace(): Workspace {
  return {
    root_path: "./examples/demo-workspace",
    manifest: {
      version: 1,
      name: "Kestrel Demo Workspace",
      description: "Local-first Git-friendly API workspace",
      active_environment: "local",
      globals: [{ key: "app_client", value: "kestrel-studio", enabled: true, secret: false }],
    },
    environments: [
      {
        version: 1,
        name: "local",
        color: "#10B981",
        variables: [
          { key: "base_url", value: "http://127.0.0.1:4010", enabled: true, secret: false },
          { key: "api_token", value: "", enabled: true, secret: true },
        ],
      },
      {
        version: 1,
        name: "production",
        color: "#F43F5E",
        variables: [
          { key: "base_url", value: "https://httpbin.org", enabled: true, secret: false },
        ],
      },
    ],
    collections: [
      {
        version: 1,
        id: "col-demo-api",
        slug: "demo-store",
        name: "Demo Store API",
        description: "Sample REST + GraphQL requests",
        auth: { type: "none" },
        variables: [{ key: "store_region", value: "sa-east-1", enabled: true, secret: false }],
        scripts: {},
        folders: ["orders"],
        requests: [
          {
            version: 1,
            id: "req-health",
            name: "Health Check",
            protocol: "http",
            tags: ["core"],
            sort_order: 1,
            http: {
              method: "GET",
              url: "{{base_url}}/api/health",
              query: [],
              headers: [{ key: "X-Client", value: "{{app_client}}", enabled: true }],
              auth: { type: "none" },
              body: { type: "none" },
              settings: {
                timeout_ms: 30000,
                follow_redirects: true,
                max_redirects: 10,
                verify_tls: true,
                store_cookies: true,
              },
            },
            assertions: [
              { name: "Status is 200", target: "status", operator: "eq", expected: 200, enabled: true },
              {
                name: "Latency < 250ms",
                target: "response_time_ms",
                operator: "lt",
                expected: 250,
                enabled: true,
              },
              {
                name: "JSON $.status == ok",
                target: "json_path",
                path: "$.status",
                operator: "eq",
                expected: "ok",
                enabled: true,
              },
            ],
            scripts: {
              pre_request: "// Runs in pure-Rust Boa Engine before HTTP dispatch\nconsole.log('Preparing health check...');",
              post_response:
                "pm.test('API reports ok status', function () {\n  pm.response.to.have.status(200);\n  const body = pm.response.json();\n  pm.expect(body.status).to.equal('ok');\n});",
            },
          },
          {
            version: 1,
            id: "req-create-order",
            name: "Create Order",
            protocol: "http",
            tags: ["orders"],
            sort_order: 2,
            folder_path: "orders",
            http: {
              method: "POST",
              url: "{{base_url}}/api/orders",
              query: [],
              headers: [{ key: "X-Request-Id", value: "{{$uuid}}", enabled: true }],
              auth: { type: "none" },
              body: {
                type: "json",
                content: JSON.stringify(
                  {
                    customerEmail: "{{$randomEmail}}",
                    region: "{{store_region}}",
                    items: [{ sku: "KESTREL-PRO", qty: 1 }],
                  },
                  null,
                  2
                ),
              },
              settings: {
                timeout_ms: 30000,
                follow_redirects: true,
                max_redirects: 10,
                verify_tls: true,
                store_cookies: true,
              },
            },
            assertions: [
              { name: "Created 201", target: "status", operator: "eq", expected: 201, enabled: true },
            ],
            scripts: {
              post_response:
                "pm.test('Captures orderId', function () {\n  const body = pm.response.json();\n  pm.expect(body).to.have.property('orderId');\n  pm.environment.set('order_id', body.orderId);\n});",
            },
          },
        ],
      },
    ],
  };
}

export function normalizeSavedRequest(req: SavedRequest): SavedRequest {
  return {
    ...req,
    tags: Array.isArray(req.tags) ? req.tags : [],
    assertions: Array.isArray(req.assertions) ? req.assertions : [],
    scripts: req.scripts ?? {},
    http: req.http
      ? {
          ...req.http,
          query: Array.isArray(req.http.query) ? req.http.query : [],
          headers: Array.isArray(req.http.headers) ? req.http.headers : [],
          auth: req.http.auth ?? { type: "none" },
          body: req.http.body ?? { type: "none" },
          settings: req.http.settings ?? {
            timeout_ms: 30000,
            follow_redirects: true,
            max_redirects: 10,
            verify_tls: true,
            store_cookies: true,
          },
        }
      : req.http,
    ws: req.ws
      ? {
          ...req.ws,
          headers: Array.isArray(req.ws.headers) ? req.ws.headers : [],
          subprotocols: Array.isArray(req.ws.subprotocols) ? req.ws.subprotocols : [],
        }
      : req.ws,
    sse: req.sse
      ? {
          ...req.sse,
          headers: Array.isArray(req.sse.headers) ? req.sse.headers : [],
        }
      : req.sse,
    grpc: req.grpc
      ? {
          ...req.grpc,
          import_paths: Array.isArray(req.grpc.import_paths) ? req.grpc.import_paths : [],
          stream_messages: Array.isArray(req.grpc.stream_messages) ? req.grpc.stream_messages : [],
          metadata: Array.isArray(req.grpc.metadata) ? req.grpc.metadata : [],
        }
      : req.grpc,
  };
}

export function normalizeWorkspace(ws: Workspace): Workspace {
  return {
    ...ws,
    manifest: {
      ...ws.manifest,
      globals: Array.isArray(ws.manifest?.globals) ? ws.manifest.globals : [],
    },
    collections: Array.isArray(ws.collections)
      ? ws.collections.map((col) => ({
          ...col,
          auth: col.auth ?? { type: "none" },
          scripts: col.scripts ?? {},
          variables: Array.isArray(col.variables) ? col.variables : [],
          folders: Array.isArray(col.folders) ? col.folders : [],
          requests: Array.isArray(col.requests)
            ? col.requests.map(normalizeSavedRequest)
            : [],
        }))
      : [],
    environments: Array.isArray(ws.environments)
      ? ws.environments.map((env) => ({
          ...env,
          variables: Array.isArray(env.variables) ? env.variables : [],
        }))
      : [],
  };
}

export const kestrelIpc = {
  pickDirectory: async (title = "Select Kestrel Workspace Folder"): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await openNativeDialog({
      directory: true,
      multiple: false,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },

  pickFile: async (
    title: string,
    filters: { name: string; extensions: string[] }[]
  ): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await openNativeDialog({
      directory: false,
      multiple: false,
      title,
      filters,
    });
    return typeof selected === "string" ? selected : null;
  },

  workspaceOpen: (rootPath: string) =>
    (isTauriRuntime()
      ? invoke<Workspace>("workspace_open", { rootPath })
      : Promise.resolve(createStarterWorkspace())
    ).then(normalizeWorkspace),

  workspaceOpenDefault: () =>
    (isTauriRuntime()
      ? invoke<Workspace>("workspace_open_default")
      : Promise.resolve(createStarterWorkspace())
    ).then(normalizeWorkspace),

  workspaceInit: (rootPath: string, name: string) =>
    (isTauriRuntime()
      ? invoke<Workspace>("workspace_init", { rootPath, name })
      : Promise.resolve({ ...createStarterWorkspace(), root_path: rootPath })
    ).then(normalizeWorkspace),

  saveCollection: (collection: Collection) =>
    invoke<Workspace>("workspace_save_collection", { collection }).then(normalizeWorkspace),

  deleteCollection: (collectionSlug: string) =>
    invoke<Workspace>("workspace_delete_collection", { collectionSlug }).then(normalizeWorkspace),

  createFolder: (collectionSlug: string, folderPath: string) =>
    invoke<Workspace>("workspace_create_folder", { collectionSlug, folderPath }).then(
      normalizeWorkspace
    ),

  renameFolder: (collectionSlug: string, oldFolderPath: string, newFolderPath: string) =>
    invoke<Workspace>("workspace_rename_folder", {
      collectionSlug,
      oldFolderPath,
      newFolderPath,
    }).then(normalizeWorkspace),

  deleteFolder: (collectionSlug: string, folderPath: string) =>
    invoke<Workspace>("workspace_delete_folder", { collectionSlug, folderPath }).then(
      normalizeWorkspace
    ),

  saveRequest: (collectionSlug: string, request: SavedRequest) =>
    invoke<Workspace>("workspace_save_request", { collectionSlug, request }).then(normalizeWorkspace),

  moveRequest: (
    fromCollection: string,
    requestId: string,
    toCollection: string,
    toFolder: string | null
  ) =>
    invoke<Workspace>("workspace_move_request", {
      fromCollection,
      requestId,
      toCollection,
      toFolder,
    }).then(normalizeWorkspace),

  deleteRequest: (collectionSlug: string, requestId: string) =>
    invoke<Workspace>("workspace_delete_request", { collectionSlug, requestId }).then(
      normalizeWorkspace
    ),

  saveEnvironment: (environment: Environment) =>
    invoke<Workspace>("workspace_save_environment", { environment }).then(normalizeWorkspace),

  deleteEnvironment: (envName: string) =>
    invoke<Workspace>("workspace_delete_environment", { envName }).then(normalizeWorkspace),

  setActiveEnv: (envName: string | null) =>
    invoke<Workspace>("workspace_set_active_env", { envName }).then(normalizeWorkspace),

  openExternalUrl: async (url: string): Promise<void> => {
    if (isTauriRuntime()) {
      await invoke<void>("open_external_url", { url });
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  },

  vaultStatus: () =>
    isTauriRuntime()
      ? invoke<VaultStatusDto>("vault_status")
      : Promise.resolve({ exists: false, unlocked: false, keys: [] }),

  vaultUnlock: (passphrase: string) =>
    invoke<VaultStatusDto>("vault_unlock", { passphrase }),

  vaultLock: () => invoke<VaultStatusDto>("vault_lock"),

  vaultSetSecret: (key: string, value: string) =>
    invoke<string[]>("vault_set_secret", { key, value }),

  vaultDeleteSecret: (key: string) =>
    invoke<string[]>("vault_delete_secret", { key }),

  httpExecute: (args: {
    request: SavedRequest;
    collection_id?: string | null;
    environment_name?: string | null;
    local_vars?: Record<string, string>;
  }) => invoke<ExecutionOutcome>("http_execute", { args }),

  wsConnect: (spec: WsRequestSpec) => invoke<string>("ws_connect", { spec }),
  wsSend: (sessionId: string, payload: string) =>
    invoke<void>("ws_send", { sessionId, payload }),
  wsDisconnect: (sessionId: string) =>
    invoke<void>("ws_disconnect", { sessionId }),

  sseConnect: (spec: SseRequestSpec) => invoke<string>("sse_connect", { spec }),
  sseDisconnect: (sessionId: string) =>
    invoke<void>("sse_disconnect", { sessionId }),

  grpcInspectProto: (protoFile: string, importPaths: string[]) =>
    invoke<GrpcServiceInfo[]>("grpc_inspect_proto", { protoFile, importPaths }),

  grpcReflect: (endpoint: string, metadata: { key: string; value: string; enabled: boolean }[] = []) =>
    invoke<GrpcServiceInfo[]>("grpc_reflect", { endpoint, metadata }),

  grpcInvoke: (spec: GrpcRequestSpec) =>
    invoke<GrpcResponseData>("grpc_invoke", { spec }),

  grpcStreamStart: (spec: GrpcRequestSpec) =>
    invoke<string>("grpc_stream_start", { spec }),

  grpcStreamSend: (sessionId: string, payloadJson: string) =>
    invoke<void>("grpc_stream_send", { sessionId, payloadJson }),

  grpcStreamFinish: (sessionId: string) =>
    invoke<void>("grpc_stream_finish", { sessionId }),

  grpcStreamCancel: (sessionId: string) =>
    invoke<void>("grpc_stream_cancel", { sessionId }),

  runnerExecute: (args: {
    collection_slug: string;
    environment_name?: string | null;
    options: {
      iterations: number;
      delay_ms: number;
      bail_on_failure: boolean;
      data_rows: Record<string, string>[];
      folder_filter?: string | null;
    };
  }) => invoke<CollectionRunSummary>("runner_execute", { args }),

  loadTestRun: (config: LoadTestConfig) =>
    invoke<LoadTestSummary>("load_test_run", { config }),

  mockStart: (config: MockServerConfig) =>
    invoke<MockStatusDto>("mock_start", { config }),
  mockStop: () => invoke<MockStatusDto>("mock_stop"),
  mockStatus: () =>
    isTauriRuntime()
      ? invoke<MockStatusDto>("mock_status")
      : Promise.resolve({ running: false, base_url: null }),

  importPayload: (args: {
    format: "postman" | "postman_env" | "openapi" | "curl";
    raw_content: string;
    target_collection?: string;
  }) => invoke<Workspace>("import_payload", { args }).then(normalizeWorkspace),

  importFile: (args: {
    format: "postman" | "postman_env" | "openapi" | "curl";
    file_path: string;
    target_collection?: string;
  }) => invoke<Workspace>("import_file", { args }).then(normalizeWorkspace),

  exportPostman: (collectionSlug: string) =>
    invoke<string>("export_postman", { collectionSlug }),

  generateCode: (spec: HttpRequestSpec, target: CodegenTarget) =>
    invoke<string>("generate_code_snippet", { spec, target }),

  diffResponses: (left: string, right: string) =>
    invoke<DiffReport>("diff_responses", { left, right }),

  historyList: (limit = 50) =>
    isTauriRuntime()
      ? invoke<HistoryEntry[]>("history_list", { limit })
      : Promise.resolve([]),

  historyClear: () => invoke<void>("history_clear"),

  onWsEvent: (cb: (ev: WsEvent) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<WsEvent>("kestrel://ws-event", (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  onSseEvent: (cb: (ev: SseEvent) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<SseEvent>("kestrel://sse-event", (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  onMockHit: (cb: (ev: MockHitLog) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<MockHitLog>("kestrel://mock-hit", (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  onRunnerStep: (cb: (ev: RequestRunResult) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<RequestRunResult>("kestrel://runner-step", (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  onGrpcEvent: (cb: (ev: GrpcStreamEvent) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<GrpcStreamEvent>("kestrel://grpc-event", (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  oauthPkceStart: (config: OAuth2PkceConfig) =>
    invoke<OAuth2PkceStartInfo>("oauth_pkce_start", { config }),

  oauthPkceWait: (sessionId: string) =>
    invoke<OAuth2TokenResult>("oauth_pkce_wait", { sessionId }),

  oauthPkceCancel: (sessionId: string) =>
    invoke<void>("oauth_pkce_cancel", { sessionId }),

  oauthRefreshToken: (args: {
    tokenUrl: string;
    clientId: string;
    clientSecret?: string | null;
    refreshToken: string;
  }) => invoke<OAuth2TokenResult>("oauth_refresh_token", args),

  proxyStart: (config: ProxyConfig) =>
    invoke<ProxyStatusDto>("proxy_start", { config }),

  proxyStop: () => invoke<ProxyStatusDto>("proxy_stop"),

  proxyStatus: () =>
    isTauriRuntime()
      ? invoke<ProxyStatusDto>("proxy_status")
      : Promise.resolve({ running: false, proxy_url: null, target_base_url: null }),

  proxyListCaptures: () =>
    isTauriRuntime()
      ? invoke<CapturedExchange[]>("proxy_list_captures")
      : Promise.resolve([]),

  proxyClearCaptures: () => invoke<void>("proxy_clear_captures"),

  proxySaveCapture: (capture: CapturedExchange, collectionSlug: string) =>
    invoke<Workspace>("proxy_save_capture", { capture, collectionSlug }).then(normalizeWorkspace),

  onProxyCapture: (cb: (ev: CapturedExchange) => void): Promise<UnlistenFn> =>
    isTauriRuntime()
      ? listen<CapturedExchange>("kestrel://proxy-capture", (e) => cb(e.payload))
      : Promise.resolve(() => {}),
};
