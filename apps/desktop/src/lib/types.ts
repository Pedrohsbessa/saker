export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS"
  | "TRACE";

export interface ErrorPayload {
  code: string;
  message: string;
}

export type ProtocolKind = "http" | "graphql" | "websocket" | "sse" | "grpc";

export interface KeyValue {
  key: string;
  value: string;
  enabled: boolean;
  description?: string | null;
}

export interface MultipartField {
  name: string;
  value: string;
  file_path?: string | null;
  content_type?: string | null;
  enabled: boolean;
}

export type RequestBody =
  | { type: "none" }
  | { type: "json"; content: string }
  | { type: "raw"; content: string; content_type: string }
  | { type: "form_url_encoded"; fields: KeyValue[] }
  | { type: "multipart"; fields: MultipartField[] }
  | {
      type: "graph_ql";
      query: string;
      variables?: string | null;
      operation_name?: string | null;
    }
  | { type: "binary"; file_path: string };

export type AuthConfig =
  | { type: "none" }
  | { type: "inherit" }
  | { type: "bearer"; token: string; prefix: string }
  | { type: "basic"; username: string; password: string }
  | {
      type: "api_key";
      key: string;
      value: string;
      location: "header" | "query";
    }
  | {
      type: "o_auth2_client_credentials";
      token_url: string;
      client_id: string;
      client_secret: string;
      scope?: string | null;
      audience?: string | null;
    }
  | {
      type: "o_auth2_auth_code_pkce";
      auth_url: string;
      token_url: string;
      client_id: string;
      client_secret?: string | null;
      scope?: string | null;
      access_token?: string | null;
      refresh_token?: string | null;
    };

export interface OAuth2PkceConfig {
  auth_url: string;
  token_url: string;
  client_id: string;
  client_secret?: string | null;
  scope?: string | null;
  audience?: string | null;
  callback_port: number;
  timeout_secs: number;
}

export interface OAuth2PkceStartInfo {
  session_id: string;
  authorization_url: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
}

export interface OAuth2TokenResult {
  access_token: string;
  token_type: string;
  expires_in?: number | null;
  refresh_token?: string | null;
  scope?: string | null;
}

export interface ProxyConfig {
  host: string;
  port: number;
  target_base_url?: string | null;
}

export interface ProxyStatusDto {
  running: boolean;
  proxy_url?: string | null;
  target_base_url?: string | null;
}

export interface CapturedExchange {
  id: string;
  timestamp: string;
  method: string;
  url: string;
  request_headers: [string, string][];
  request_body: string;
  status: number;
  response_headers: [string, string][];
  response_body: string;
  duration_ms: number;
  response_size_bytes: number;
}

export interface RequestSettings {
  timeout_ms: number;
  follow_redirects: boolean;
  max_redirects: number;
  verify_tls: boolean;
  proxy_url?: string | null;
  store_cookies: boolean;
}

export interface HttpRequestSpec {
  method: HttpMethod;
  url: string;
  query: KeyValue[];
  headers: KeyValue[];
  auth: AuthConfig;
  body: RequestBody;
  settings: RequestSettings;
}

export type AssertionTarget =
  | "status"
  | "response_time_ms"
  | "body_size_bytes"
  | "body_contains"
  | "body_equals"
  | "header"
  | "json_path"
  | "json_schema"
  | "regex";

export type AssertionOperator =
  | "eq"
  | "neq"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "contains"
  | "not_contains"
  | "exists"
  | "not_exists"
  | "matches"
  | "is_type"
  | "valid_schema";

export interface Assertion {
  name?: string | null;
  target: AssertionTarget;
  path?: string | null;
  operator: AssertionOperator;
  expected?: string | number | boolean | null;
  enabled: boolean;
}

export interface RequestScripts {
  pre_request?: string | null;
  post_response?: string | null;
}

export interface WsRequestSpec {
  url: string;
  headers: KeyValue[];
  subprotocols: string[];
  initial_message?: string | null;
}

export interface SseRequestSpec {
  url: string;
  headers: KeyValue[];
  last_event_id?: string | null;
}

export interface GrpcRequestSpec {
  endpoint: string;
  service: string;
  method: string;
  proto_file?: string | null;
  import_paths: string[];
  payload_json: string;
  stream_messages?: string[];
  metadata: KeyValue[];
  timeout_ms: number;
}

export interface SavedRequest {
  version: number;
  id: string;
  name: string;
  description?: string | null;
  protocol: ProtocolKind;
  tags: string[];
  sort_order: number;
  folder_path?: string | null;
  http?: HttpRequestSpec | null;
  ws?: WsRequestSpec | null;
  sse?: SseRequestSpec | null;
  grpc?: GrpcRequestSpec | null;
  assertions: Assertion[];
  scripts: RequestScripts;
}

export interface Variable {
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
  description?: string | null;
}

export interface Environment {
  version: number;
  name: string;
  color?: string | null;
  variables: Variable[];
}

export interface Collection {
  version: number;
  id: string;
  name: string;
  description?: string | null;
  auth: AuthConfig;
  variables: Variable[];
  scripts: RequestScripts;
  requests: SavedRequest[];
  folders: string[];
  slug: string;
}

export interface WorkspaceManifest {
  version: number;
  name: string;
  description?: string | null;
  active_environment?: string | null;
  globals: Variable[];
}

export interface Workspace {
  root_path: string;
  manifest: WorkspaceManifest;
  collections: Collection[];
  environments: Environment[];
}

export interface ResponseHeader {
  name: string;
  value: string;
}

export interface ResponseCookie {
  name: string;
  value: string;
  domain?: string | null;
  path?: string | null;
  http_only: boolean;
  secure: boolean;
  expires?: string | null;
}

export interface HttpResponseData {
  status: number;
  status_text: string;
  http_version: string;
  final_url: string;
  headers: ResponseHeader[];
  cookies: ResponseCookie[];
  body_text: string;
  body_is_binary: boolean;
  content_type?: string | null;
  timings: {
    total_ms: number;
    ttfb_ms?: number | null;
    download_ms?: number | null;
  };
  size: {
    headers_bytes: number;
    body_bytes: number;
    total_bytes: number;
  };
  timestamp: string;
}

export interface AssertionResult {
  label: string;
  passed: boolean;
  actual: string;
  expected: string;
  message?: string | null;
}

export interface TestResult {
  name: string;
  passed: boolean;
  error?: string | null;
  duration_ms: number;
}

export interface ConsoleEntry {
  level: "log" | "info" | "warn" | "error";
  message: string;
  phase: "pre_request" | "post_response";
}

export interface ExecutionOutcome {
  request_id: string;
  request_name: string;
  resolved_url: string;
  resolved_method: string;
  response: HttpResponseData;
  assertions: AssertionResult[];
  script_tests: TestResult[];
  console_logs: ConsoleEntry[];
  env_updates: [string, string | null][];
  passed: boolean;
}

export interface VaultStatusDto {
  exists: boolean;
  unlocked: boolean;
  keys: string[];
}

export interface WsEvent {
  session_id: string;
  timestamp: string;
  direction: "incoming" | "outgoing" | "system";
  kind: string;
  payload: string;
}

export interface SseEvent {
  session_id: string;
  timestamp: string;
  id?: string | null;
  event: string;
  data: string;
  retry_ms?: number | null;
}

export interface GrpcMethodInfo {
  name: string;
  full_name: string;
  input_type: string;
  output_type: string;
  client_streaming: boolean;
  server_streaming: boolean;
  sample_payload_json: string;
}

export interface GrpcServiceInfo {
  full_name: string;
  methods: GrpcMethodInfo[];
}

export type GrpcCallKind =
  | "unary"
  | "server_streaming"
  | "client_streaming"
  | "bidi_streaming";

export interface GrpcResponseData {
  status_code: number;
  status_name: string;
  status_message: string;
  payload_json: string;
  messages: string[];
  call_kind: GrpcCallKind;
  metadata: [string, string][];
  duration_ms: number;
}

export interface GrpcStreamEvent {
  session_id: string;
  timestamp: string;
  direction: "incoming" | "outgoing" | "system";
  kind: string;
  payload_json: string;
  sequence: number;
}

export interface RequestRunResult {
  iteration: number;
  request_id: string;
  request_name: string;
  passed: boolean;
  outcome?: ExecutionOutcome | null;
  error?: string | null;
}

export interface CollectionRunSummary {
  collection_name: string;
  iterations: number;
  total_requests: number;
  passed_requests: number;
  failed_requests: number;
  total_assertions: number;
  passed_assertions: number;
  failed_assertions: number;
  total_duration_ms: number;
  passed: boolean;
  results: RequestRunResult[];
}

export interface LoadTestConfig {
  request: HttpRequestSpec;
  virtual_users: number;
  duration_secs: number;
  total_requests?: number | null;
  ramp_up_secs: number;
}

export interface LoadTestSummary {
  target_url: string;
  method: string;
  virtual_users: number;
  elapsed_secs: number;
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
  error_rate_pct: number;
  requests_per_sec: number;
  total_bytes_received: number;
  throughput_mb_per_sec: number;
  latency: {
    min_ms: number;
    mean_ms: number;
    p50_ms: number;
    p90_ms: number;
    p95_ms: number;
    p99_ms: number;
    max_ms: number;
  };
  status_counts: Record<string, number>;
  error_counts: Record<string, number>;
}

export interface MockRoute {
  id: string;
  name: string;
  method: string;
  path: string;
  status: number;
  headers: Record<string, string>;
  body: string;
  delay_ms: number;
  enabled: boolean;
}

export interface MockServerConfig {
  host: string;
  port: number;
  cors: boolean;
  routes: MockRoute[];
}

export interface MockStatusDto {
  running: boolean;
  base_url?: string | null;
}

export interface MockHitLog {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  query: string;
  matched_route?: string | null;
  status: number;
  duration_ms: number;
  request_headers: [string, string][];
  request_body: string;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  protocol: ProtocolKind;
  method: string;
  url: string;
  request_id?: string | null;
  request_name?: string | null;
  status: number;
  duration_ms: number;
  size_bytes: number;
  passed: boolean;
  response_preview: string;
}

export interface DiffReport {
  identical: boolean;
  is_json: boolean;
  json_changes: {
    path: string;
    kind: "added" | "removed" | "changed";
    left?: string | null;
    right?: string | null;
  }[];
  text_lines: { tag: string; content: string }[];
}

export type CodegenTarget =
  | "curl"
  | "rust_reqwest"
  | "type_script_fetch"
  | "python_requests"
  | "go_net_http";
