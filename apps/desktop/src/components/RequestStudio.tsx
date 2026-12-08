import {
  CheckCircle2,
  Code2,
  Copy,
  GitCompare,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../lib/cn";
import { kestrelIpc } from "../lib/ipc";
import type {
  Assertion,
  AssertionOperator,
  AssertionTarget,
  AuthConfig,
  CodegenTarget,
  DiffReport,
  ExecutionOutcome,
  HttpMethod,
  HttpRequestSpec,
  RequestBody,
  SavedRequest,
} from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { KeyValueEditor } from "./KeyValueEditor";
import { VariableUrlInput } from "./VariableUrlInput";
import { Button, Input, StatusBadge, Tabs } from "./ui/primitives";
import type { VariableSuggestion } from "../lib/variableSuggestions";

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

interface RequestStudioProps {
  request: SavedRequest;
  collectionId: string | null;
  activeEnvName: string | null;
  variables: Map<string, VariableSuggestion>;
  onChangeRequest: (next: SavedRequest) => void;
  onSave: () => Promise<void>;
  onExecuted: (outcome: ExecutionOutcome) => void;
  previousBodyForDiff: string | null;
  initialOutcome?: ExecutionOutcome | null;
}

type AsyncExecState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; outcome: ExecutionOutcome }
  | { status: "error"; message: string };

export function RequestStudio({
  request,
  collectionId,
  activeEnvName,
  variables,
  onChangeRequest,
  onSave,
  onExecuted,
  previousBodyForDiff,
  initialOutcome = null,
}: RequestStudioProps) {
  const [execState, setExecState] = useState<AsyncExecState>(
    initialOutcome ? { status: "success", outcome: initialOutcome } : { status: "idle" }
  );
  const [codegenTarget, setCodegenTarget] = useState<CodegenTarget>("curl");
  const [codegenText, setCodegenText] = useState<string>("");
  const [diffReport, setDiffReport] = useState<DiffReport | null>(null);
  const [copied, setCopied] = useState(false);

  const http: HttpRequestSpec = {
    method: request.http?.method ?? "GET",
    url: request.http?.url ?? "",
    query: request.http?.query ?? [],
    headers: request.http?.headers ?? [],
    auth: request.http?.auth ?? { type: "none" },
    body: request.http?.body ?? { type: "none" },
    settings: request.http?.settings ?? {
      timeout_ms: 30000,
      follow_redirects: true,
      max_redirects: 10,
      verify_tls: true,
      store_cookies: true,
    },
  };
  const assertions = request.assertions ?? [];

  const updateHttp = (patch: Partial<HttpRequestSpec>) => {
    onChangeRequest({ ...request, http: { ...http, ...patch } });
  };

  const handleSend = async () => {
    setExecState({ status: "loading" });
    setDiffReport(null);
    try {
      const outcome = await kestrelIpc.httpExecute({
        request,
        collection_id: collectionId,
        environment_name: activeEnvName,
      });
      setExecState({ status: "success", outcome });
      onExecuted(outcome);
    } catch (err: unknown) {
      const msg =
        typeof err === "object" && err && "message" in err
          ? String((err as { message: unknown }).message)
          : String(err);
      setExecState({ status: "error", message: msg });
    }
  };

  const handleGenerateCode = async (target: CodegenTarget) => {
    setCodegenTarget(target);
    try {
      const snippet = await kestrelIpc.generateCode(http, target);
      setCodegenText(snippet);
    } catch {
      setCodegenText(`curl -X ${http.method} '${http.url}'`);
    }
  };

  const handleRunDiff = async () => {
    if (execState.status !== "success" || !previousBodyForDiff) return;
    try {
      const rep = await kestrelIpc.diffResponses(
        previousBodyForDiff,
        execState.outcome.response.body_text
      );
      setDiffReport(rep);
    } catch {
      setDiffReport(null);
    }
  };

  const formattedResponseBody = useMemo(() => {
    if (execState.status !== "success") return "";
    const raw = execState.outcome.response.body_text;
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }, [execState]);

  const activeOutcome = execState.status === "success" ? execState.outcome : null;
  const totalChecks = activeOutcome
    ? activeOutcome.assertions.length + activeOutcome.script_tests.length
    : 0;
  const passedChecks = activeOutcome
    ? activeOutcome.assertions.filter((a) => a.passed).length +
      activeOutcome.script_tests.filter((t) => t.passed).length
    : 0;

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Top Request Execution Bar */}
      <div className="flex items-center gap-2 border-b border-border-subtle bg-surface-1 px-3 py-2.5 shrink-0">
        <Input
          value={request.name}
          onChange={(e) => onChangeRequest({ ...request, name: e.target.value })}
          aria-label="Request name"
          className="w-44 font-medium bg-transparent border-transparent hover:border-border-subtle focus-visible:bg-surface-2"
        />
        <div className="flex flex-1 items-center rounded-[7px] border border-border-subtle bg-surface-2 focus-within:border-accent transition-colors">
          <select
            value={http.method}
            onChange={(e) => updateHttp({ method: e.target.value as HttpMethod })}
            aria-label="HTTP Method"
            className="h-8 bg-transparent pl-2.5 pr-1 font-mono text-xs font-bold text-accent focus:outline-none cursor-pointer"
          >
            {METHODS.map((m) => (
              <option key={m} value={m} className="bg-surface-1 text-fg-primary">
                {m}
              </option>
            ))}
          </select>
          <div className="h-4 w-px bg-border-subtle mx-1" />
          <VariableUrlInput
            value={http.url}
            onChange={(url) => updateHttp({ url })}
            variables={variables}
            onSubmit={() => void handleSend()}
            placeholder="https://api.example.com/v1/resource or {{base_url}}/users"
          />
        </div>
        <Button
          variant="primary"
          size="md"
          onClick={() => void handleSend()}
          disabled={execState.status === "loading"}
          title="Send Request (⌘Enter)"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          {execState.status === "loading" ? "Sending..." : "Send"}
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={() => void onSave()}
          title="Save .toml to Git workspace (⌘S)"
        >
          <Save className="h-3.5 w-3.5" />
          Save
        </Button>
      </div>

      {/* Main Split Workspace: Left/Top Request Config, Right/Bottom Response Telemetry */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border-subtle">
        {/* Request Editor Pane */}
        <Tabs defaultValue="body" className="min-h-0 bg-canvas">
          <Tabs.List className="bg-surface-1">
            <Tabs.Trigger value="params" badge={http.query.filter((q) => q.enabled).length}>
              Params
            </Tabs.Trigger>
            <Tabs.Trigger value="headers" badge={http.headers.filter((h) => h.enabled).length}>
              Headers
            </Tabs.Trigger>
            <Tabs.Trigger value="auth">Auth</Tabs.Trigger>
            <Tabs.Trigger value="body">Body</Tabs.Trigger>
            <Tabs.Trigger value="assertions" badge={assertions.filter((a) => a.enabled).length}>
              Assertions
            </Tabs.Trigger>
            <Tabs.Trigger value="scripts">Scripts (pm.*)</Tabs.Trigger>
            <Tabs.Trigger value="code">Code</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="params">
            <KeyValueEditor
              items={http.query}
              onChange={(query) => updateHttp({ query })}
              keyPlaceholder="Query Param"
              valuePlaceholder="Value (supports {{var}})"
              addLabel="Add Query Param"
            />
          </Tabs.Content>

          <Tabs.Content value="headers">
            <KeyValueEditor
              items={http.headers}
              onChange={(headers) => updateHttp({ headers })}
              keyPlaceholder="Header Name"
              valuePlaceholder="Value (supports {{var}} & {{$uuid}})"
              addLabel="Add Header"
            />
          </Tabs.Content>

          <Tabs.Content value="auth">
            <AuthEditor auth={http.auth} onChange={(auth) => updateHttp({ auth })} />
          </Tabs.Content>

          <Tabs.Content value="body">
            <BodyEditor
              body={http.body}
              variables={variables}
              onSubmit={() => void handleSend()}
              onChange={(body) => updateHttp({ body })}
            />
          </Tabs.Content>

          <Tabs.Content value="assertions">
            <AssertionsEditor
              assertions={assertions}
              onChange={(nextAssertions) => onChangeRequest({ ...request, assertions: nextAssertions })}
            />
          </Tabs.Content>

          <Tabs.Content value="scripts">
            <div className="p-3 space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-fg-secondary">
                    Pre-request Script <span className="text-fg-muted">(Boa ES2023 · type pm. for autocomplete)</span>
                  </label>
                </div>
                <CodeEditor
                  value={request.scripts?.pre_request ?? ""}
                  onChange={(val) =>
                    onChangeRequest({
                      ...request,
                      scripts: { ...(request.scripts ?? {}), pre_request: val || null },
                    })
                  }
                  language="javascript"
                  variables={variables}
                  minHeight="130px"
                  maxHeight="260px"
                  placeholder="// pm.environment.set('nonce', Date.now());"
                  ariaLabel="Pre-request script editor"
                  onSubmit={() => void handleSend()}
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-fg-secondary">
                    Post-response Test Script{" "}
                    <span className="text-fg-muted">(pm.test / pm.expect / pm.response)</span>
                  </label>
                </div>
                <CodeEditor
                  value={request.scripts?.post_response ?? ""}
                  onChange={(val) =>
                    onChangeRequest({
                      ...request,
                      scripts: { ...(request.scripts ?? {}), post_response: val || null },
                    })
                  }
                  language="javascript"
                  variables={variables}
                  minHeight="180px"
                  maxHeight="340px"
                  placeholder={"pm.test('Status 200', function () {\n  pm.response.to.have.status(200);\n});"}
                  ariaLabel="Post-response script editor"
                  onSubmit={() => void handleSend()}
                />
              </div>
            </div>
          </Tabs.Content>

          <Tabs.Content value="code">
            <div className="p-3 space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["curl", "cURL"],
                    ["rust_reqwest", "Rust (reqwest)"],
                    ["type_script_fetch", "TypeScript (fetch)"],
                    ["python_requests", "Python (requests)"],
                    ["go_net_http", "Go (net/http)"],
                  ] as [CodegenTarget, string][]
                ).map(([id, label]) => (
                  <Button
                    key={id}
                    size="xs"
                    variant={codegenTarget === id ? "primary" : "secondary"}
                    onClick={() => void handleGenerateCode(id)}
                  >
                    <Code2 className="h-3 w-3" />
                    {label}
                  </Button>
                ))}
              </div>
              <pre className="rounded-[8px] border border-border-subtle bg-surface-1 p-3 font-mono text-xs text-fg-primary overflow-x-auto whitespace-pre-wrap">
                {codegenText || "Select a target above to generate a client snippet."}
              </pre>
            </div>
          </Tabs.Content>
        </Tabs>

        {/* Response Inspector Pane */}
        <div className="flex flex-col min-h-0 bg-canvas">
          {/* Telemetry Status Strip */}
          <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-surface-1 px-3 py-2 shrink-0">
            {activeOutcome ? (
              <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                <StatusBadge status={activeOutcome.response.status} />
                <span className="font-medium text-fg-primary">
                  {activeOutcome.response.status_text}
                </span>
                <span className="text-fg-muted">·</span>
                <span className="font-mono text-fg-secondary">
                  {activeOutcome.response.timings.total_ms}ms
                  {activeOutcome.response.timings.ttfb_ms != null && (
                    <span className="text-fg-muted">
                      {" "}
                      (TTFB {activeOutcome.response.timings.ttfb_ms}ms)
                    </span>
                  )}
                </span>
                <span className="text-fg-muted">·</span>
                <span className="font-mono text-fg-secondary">
                  {(activeOutcome.response.size.body_bytes / 1024).toFixed(2)} KB
                </span>
                {totalChecks > 0 && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] font-medium",
                      activeOutcome.passed
                        ? "bg-success/15 text-success"
                        : "bg-danger/15 text-danger"
                    )}
                  >
                    {activeOutcome.passed ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <XCircle className="h-3 w-3" />
                    )}
                    {passedChecks}/{totalChecks} checks
                  </span>
                )}
              </div>
            ) : (
              <span className="text-xs font-medium text-fg-muted">Response Telemetry</span>
            )}
            {activeOutcome && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  void navigator.clipboard.writeText(formattedResponseBody);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                }}
              >
                <Copy className="h-3 w-3" />
                {copied ? "Copied" : "Copy"}
              </Button>
            )}
          </div>

          {execState.status === "idle" && (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="rounded-[10px] border border-border-subtle bg-surface-1 px-6 py-5 max-w-sm">
                <p className="font-display text-sm font-semibold text-fg-primary">
                  Ready to dispatch
                </p>
                <p className="mt-1.5 text-xs text-fg-muted leading-relaxed">
                  Press <kbd className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">⌘Enter</kbd> or click <strong>Send</strong>. Pre-request scripts, variable interpolation, HTTP execution, `pm.test` checks, and declarative assertions run natively in Rust.
                </p>
              </div>
            </div>
          )}

          {execState.status === "loading" && (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="flex items-center gap-2.5 text-xs text-fg-secondary">
                <span className="h-2.5 w-2.5 animate-ping rounded-full bg-accent" />
                Executing pipeline in native Rust runtime...
              </div>
            </div>
          )}

          {execState.status === "error" && (
            <div className="p-4">
              <div className="rounded-[8px] border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger">
                <p className="font-semibold">Request Failed</p>
                <p className="mt-1 font-mono whitespace-pre-wrap">{execState.message}</p>
              </div>
            </div>
          )}

          {activeOutcome && (
            <Tabs defaultValue="body" className="flex-1 min-h-0">
              <Tabs.List className="bg-surface-1">
                <Tabs.Trigger value="body">Body</Tabs.Trigger>
                <Tabs.Trigger value="headers" badge={activeOutcome.response.headers.length}>
                  Headers
                </Tabs.Trigger>
                <Tabs.Trigger value="cookies" badge={activeOutcome.response.cookies.length}>
                  Cookies
                </Tabs.Trigger>
                <Tabs.Trigger value="tests" badge={totalChecks}>
                  Checks & Tests
                </Tabs.Trigger>
                <Tabs.Trigger value="console" badge={activeOutcome.console_logs.length}>
                  Console
                </Tabs.Trigger>
                <Tabs.Trigger value="diff">Diff</Tabs.Trigger>
              </Tabs.List>

              <Tabs.Content value="body" className="p-3">
                <CodeEditor
                  value={formattedResponseBody || "<empty body>"}
                  language={
                    activeOutcome.response.content_type?.includes("json") ||
                    formattedResponseBody.trimStart().startsWith("{") ||
                    formattedResponseBody.trimStart().startsWith("[")
                      ? "json"
                      : "plain"
                  }
                  readOnly
                  showJsonStatus={false}
                  minHeight="280px"
                  maxHeight="620px"
                  ariaLabel="HTTP response body"
                />
              </Tabs.Content>

              <Tabs.Content value="headers" className="p-3">
                <div className="rounded-[8px] border border-border-subtle overflow-hidden divide-y divide-border-subtle">
                  {activeOutcome.response.headers.map((h, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-[180px_1fr] gap-2 bg-surface-1 px-3 py-1.5 font-mono text-xs"
                    >
                      <span className="text-fg-secondary font-medium truncate">{h.name}</span>
                      <span className="text-fg-primary break-all">{h.value}</span>
                    </div>
                  ))}
                </div>
              </Tabs.Content>

              <Tabs.Content value="cookies" className="p-3">
                {activeOutcome.response.cookies.length === 0 ? (
                  <p className="text-xs text-fg-muted p-2">No Set-Cookie headers returned.</p>
                ) : (
                  <div className="rounded-[8px] border border-border-subtle overflow-hidden divide-y divide-border-subtle">
                    {activeOutcome.response.cookies.map((c, i) => (
                      <div key={i} className="bg-surface-1 px-3 py-2 font-mono text-xs">
                        <span className="font-semibold text-accent">{c.name}</span>={c.value}
                        <span className="ml-2 text-fg-muted">
                          {c.http_only ? "HttpOnly " : ""}
                          {c.secure ? "Secure " : ""}
                          {c.path ? `Path=${c.path}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Tabs.Content>

              <Tabs.Content value="tests" className="p-3 space-y-2">
                {totalChecks === 0 && (
                  <p className="text-xs text-fg-muted p-2">
                    No declarative assertions or `pm.test()` scripts configured for this request.
                  </p>
                )}
                {activeOutcome.assertions.map((a, i) => (
                  <div
                    key={`a-${i}`}
                    className={cn(
                      "rounded-[8px] border px-3 py-2 text-xs",
                      a.passed
                        ? "border-success/30 bg-success/8"
                        : "border-danger/35 bg-danger/10"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-fg-primary flex items-center gap-1.5">
                        {a.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-danger" />
                        )}
                        {a.label}
                      </span>
                      <span className="font-mono text-[11px] text-fg-muted">Declarative</span>
                    </div>
                    {!a.passed && (
                      <p className="mt-1 font-mono text-[11px] text-danger">
                        Expected {a.expected}, got {a.actual} {a.message ? `— ${a.message}` : ""}
                      </p>
                    )}
                  </div>
                ))}
                {activeOutcome.script_tests.map((t, i) => (
                  <div
                    key={`t-${i}`}
                    className={cn(
                      "rounded-[8px] border px-3 py-2 text-xs",
                      t.passed
                        ? "border-success/30 bg-success/8"
                        : "border-danger/35 bg-danger/10"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-fg-primary flex items-center gap-1.5">
                        {t.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-danger" />
                        )}
                        {t.name}
                      </span>
                      <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                        pm.test · {t.duration_ms}ms
                      </span>
                    </div>
                    {t.error && (
                      <p className="mt-1 font-mono text-[11px] text-danger">{t.error}</p>
                    )}
                  </div>
                ))}
              </Tabs.Content>

              <Tabs.Content value="console" className="p-3 space-y-1.5">
                {activeOutcome.console_logs.length === 0 ? (
                  <p className="text-xs text-fg-muted p-2">No script console output.</p>
                ) : (
                  activeOutcome.console_logs.map((entry, idx) => (
                    <div
                      key={idx}
                      className="rounded-[6px] border border-border-subtle bg-surface-1 px-2.5 py-1.5 font-mono text-xs flex items-start gap-2"
                    >
                      <span className="uppercase text-[10px] text-accent font-semibold">
                        [{entry.level}]
                      </span>
                      <span className="text-fg-primary whitespace-pre-wrap">{entry.message}</span>
                    </div>
                  ))
                )}
              </Tabs.Content>

              <Tabs.Content value="diff" className="p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-fg-secondary">
                    Compare current response against previous execution
                  </p>
                  <Button
                    size="xs"
                    disabled={!previousBodyForDiff}
                    onClick={() => void handleRunDiff()}
                  >
                    <GitCompare className="h-3.5 w-3.5" />
                    Compute Structural Diff
                  </Button>
                </div>
                {!previousBodyForDiff && (
                  <p className="text-xs text-fg-muted">
                    Send this request at least twice to compare responses side by side.
                  </p>
                )}
                {diffReport && (
                  <div className="space-y-2">
                    {diffReport.identical ? (
                      <div className="rounded-[8px] border border-success/30 bg-success/10 p-3 text-xs text-success">
                        Responses are structurally identical.
                      </div>
                    ) : (
                      <div className="rounded-[8px] border border-border-subtle bg-surface-1 p-2 font-mono text-xs space-y-1">
                        {diffReport.json_changes.map((c, idx) => (
                          <div key={idx} className="flex flex-wrap gap-2 py-0.5">
                            <span
                              className={cn(
                                "uppercase font-semibold",
                                c.kind === "added"
                                  ? "text-success"
                                  : c.kind === "removed"
                                  ? "text-danger"
                                  : "text-warning"
                              )}
                            >
                              {c.kind}
                            </span>
                            <span className="text-fg-primary">{c.path}</span>
                            {c.left && <span className="text-danger line-through">{c.left}</span>}
                            {c.right && <span className="text-success">{c.right}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Tabs.Content>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}

function AuthEditor({
  auth,
  onChange,
}: {
  auth: AuthConfig;
  onChange: (next: AuthConfig) => void;
}) {
  const [pkcePort, setPkcePort] = useState(8914);
  const [pkceStatus, setPkceStatus] = useState<string | null>(null);
  const [pkceAuthUrl, setPkceAuthUrl] = useState<string | null>(null);
  const [pkceSessionId, setPkceSessionId] = useState<string | null>(null);
  const [pkceBusy, setPkceBusy] = useState(false);

  const switchType = (t: AuthConfig["type"]) => {
    switch (t) {
      case "none":
        onChange({ type: "none" });
        break;
      case "inherit":
        onChange({ type: "inherit" });
        break;
      case "bearer":
        onChange({ type: "bearer", token: "{{api_token}}", prefix: "Bearer" });
        break;
      case "basic":
        onChange({ type: "basic", username: "", password: "" });
        break;
      case "api_key":
        onChange({ type: "api_key", key: "X-API-Key", value: "{{api_key}}", location: "header" });
        break;
      case "o_auth2_client_credentials":
        onChange({
          type: "o_auth2_client_credentials",
          token_url: "https://auth.example.com/oauth/token",
          client_id: "",
          client_secret: "{{oauth_secret}}",
        });
        break;
      case "o_auth2_auth_code_pkce":
        onChange({
          type: "o_auth2_auth_code_pkce",
          auth_url: "https://auth.example.com/oauth/authorize",
          token_url: "https://auth.example.com/oauth/token",
          client_id: "",
          client_secret: null,
          scope: "openid profile",
          access_token: null,
          refresh_token: null,
        });
        break;
    }
  };

  const runPkceLogin = async () => {
    if (auth.type !== "o_auth2_auth_code_pkce") return;
    setPkceBusy(true);
    setPkceStatus("Starting RFC 7636 PKCE S256 loopback callback...");
    try {
      const start = await kestrelIpc.oauthPkceStart({
        auth_url: auth.auth_url,
        token_url: auth.token_url,
        client_id: auth.client_id,
        client_secret: auth.client_secret ?? null,
        scope: auth.scope ?? null,
        audience: null,
        callback_port: pkcePort,
        timeout_secs: 180,
      });
      setPkceSessionId(start.session_id);
      setPkceAuthUrl(start.authorization_url);
      setPkceStatus(`Listening on ${start.redirect_uri} — open the link below to authorize.`);
      window.open(start.authorization_url, "_blank", "noopener,noreferrer");

      const token = await kestrelIpc.oauthPkceWait(start.session_id);
      onChange({
        ...auth,
        access_token: token.access_token,
        refresh_token: token.refresh_token ?? auth.refresh_token ?? null,
      });
      setPkceStatus("Access token acquired via PKCE S256 and attached to request.");
      setPkceSessionId(null);
    } catch (e) {
      setPkceStatus(`PKCE flow error: ${String(e)}`);
    } finally {
      setPkceBusy(false);
    }
  };

  const runRefresh = async () => {
    if (auth.type !== "o_auth2_auth_code_pkce" || !auth.refresh_token) return;
    setPkceBusy(true);
    try {
      const token = await kestrelIpc.oauthRefreshToken({
        tokenUrl: auth.token_url,
        clientId: auth.client_id,
        clientSecret: auth.client_secret ?? null,
        refreshToken: auth.refresh_token,
      });
      onChange({
        ...auth,
        access_token: token.access_token,
        refresh_token: token.refresh_token ?? auth.refresh_token,
      });
      setPkceStatus("Access token refreshed successfully.");
    } catch (e) {
      setPkceStatus(`Refresh failed: ${String(e)}`);
    } finally {
      setPkceBusy(false);
    }
  };

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center gap-2">
        <label className="text-xs text-fg-secondary w-24">Auth Strategy</label>
        <select
          value={auth.type}
          onChange={(e) => switchType(e.target.value as AuthConfig["type"])}
          aria-label="Auth strategy"
          className="h-8 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-primary"
        >
          <option value="none">No Auth</option>
          <option value="inherit">Inherit from Collection</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="api_key">API Key (Header / Query)</option>
          <option value="o_auth2_client_credentials">OAuth 2.0 Client Credentials</option>
          <option value="o_auth2_auth_code_pkce">OAuth 2.0 Auth Code + PKCE (S256)</option>
        </select>
      </div>

      {auth.type === "bearer" && (
        <div className="grid grid-cols-1 gap-2 max-w-md">
          <Input
            value={auth.prefix}
            onChange={(e) => onChange({ ...auth, prefix: e.target.value })}
            placeholder="Prefix (Bearer)"
            className="font-mono"
          />
          <Input
            value={auth.token}
            onChange={(e) => onChange({ ...auth, token: e.target.value })}
            placeholder="{{api_token}}"
            className="font-mono"
          />
        </div>
      )}

      {auth.type === "basic" && (
        <div className="grid grid-cols-2 gap-2 max-w-md">
          <Input
            value={auth.username}
            onChange={(e) => onChange({ ...auth, username: e.target.value })}
            placeholder="Username"
          />
          <Input
            type="password"
            value={auth.password}
            onChange={(e) => onChange({ ...auth, password: e.target.value })}
            placeholder="Password or {{vault_secret}}"
          />
        </div>
      )}

      {auth.type === "api_key" && (
        <div className="grid grid-cols-3 gap-2 max-w-lg">
          <Input
            value={auth.key}
            onChange={(e) => onChange({ ...auth, key: e.target.value })}
            placeholder="X-API-Key"
            className="font-mono"
          />
          <Input
            value={auth.value}
            onChange={(e) => onChange({ ...auth, value: e.target.value })}
            placeholder="{{api_key}}"
            className="font-mono"
          />
          <select
            value={auth.location}
            onChange={(e) =>
              onChange({ ...auth, location: e.target.value as "header" | "query" })
            }
            className="h-8 rounded-[6px] border border-border-subtle bg-surface-2 px-2 text-xs text-fg-primary"
          >
            <option value="header">Header</option>
            <option value="query">Query Param</option>
          </select>
        </div>
      )}

      {auth.type === "o_auth2_client_credentials" && (
        <div className="grid grid-cols-1 gap-2 max-w-md">
          <Input
            value={auth.token_url}
            onChange={(e) => onChange({ ...auth, token_url: e.target.value })}
            placeholder="Token URL"
            className="font-mono"
          />
          <Input
            value={auth.client_id}
            onChange={(e) => onChange({ ...auth, client_id: e.target.value })}
            placeholder="Client ID"
          />
          <Input
            type="password"
            value={auth.client_secret}
            onChange={(e) => onChange({ ...auth, client_secret: e.target.value })}
            placeholder="Client Secret ({{oauth_secret}})"
          />
          <Input
            value={auth.scope ?? ""}
            onChange={(e) => onChange({ ...auth, scope: e.target.value || null })}
            placeholder="Scope (optional)"
          />
        </div>
      )}

      {auth.type === "o_auth2_auth_code_pkce" && (
        <div className="grid grid-cols-1 gap-2 max-w-lg">
          <Input
            value={auth.auth_url}
            onChange={(e) => onChange({ ...auth, auth_url: e.target.value })}
            placeholder="Authorization URL (https://.../oauth/authorize)"
            className="font-mono"
          />
          <Input
            value={auth.token_url}
            onChange={(e) => onChange({ ...auth, token_url: e.target.value })}
            placeholder="Token URL (https://.../oauth/token)"
            className="font-mono"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={auth.client_id}
              onChange={(e) => onChange({ ...auth, client_id: e.target.value })}
              placeholder="Client ID"
              className="font-mono"
            />
            <Input
              type="password"
              value={auth.client_secret ?? ""}
              onChange={(e) => onChange({ ...auth, client_secret: e.target.value || null })}
              placeholder="Client Secret (optional)"
            />
          </div>
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <Input
              value={auth.scope ?? ""}
              onChange={(e) => onChange({ ...auth, scope: e.target.value || null })}
              placeholder="Scopes (e.g. openid profile email)"
            />
            <Input
              type="number"
              value={pkcePort}
              onChange={(e) => setPkcePort(Number(e.target.value))}
              placeholder="Port 8914"
              className="font-mono tabular-nums"
              title="Local loopback callback port"
            />
          </div>
          <Input
            type="password"
            value={auth.access_token ?? ""}
            onChange={(e) => onChange({ ...auth, access_token: e.target.value || null })}
            placeholder="Acquired Access Token (auto-filled on PKCE login)"
            className="font-mono"
          />
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              variant="primary"
              size="sm"
              disabled={pkceBusy}
              onClick={() => void runPkceLogin()}
            >
              {pkceBusy ? "Authorizing..." : "Start PKCE S256 Login"}
            </Button>
            {pkceSessionId && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  void kestrelIpc.oauthPkceCancel(pkceSessionId);
                  setPkceSessionId(null);
                  setPkceBusy(false);
                  setPkceStatus("Cancelled OAuth2 PKCE session.");
                }}
              >
                Cancel
              </Button>
            )}
            {auth.refresh_token && (
              <Button
                variant="secondary"
                size="sm"
                disabled={pkceBusy}
                onClick={() => void runRefresh()}
              >
                Refresh Token
              </Button>
            )}
          </div>
          {pkceStatus && (
            <p className="rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] text-fg-secondary">
              {pkceStatus}
            </p>
          )}
          {pkceAuthUrl && (
            <div className="rounded-[6px] border border-accent/30 bg-accent/10 p-2 font-mono text-[11px] break-all">
              <span className="text-fg-muted block mb-1">Authorization URL:</span>
              <a
                href={pkceAuthUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
              >
                {pkceAuthUrl}
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BodyEditor({
  body,
  variables,
  onSubmit,
  onChange,
}: {
  body: RequestBody;
  variables: Map<string, VariableSuggestion>;
  onSubmit?: () => void;
  onChange: (next: RequestBody) => void;
}) {
  const switchBody = (t: RequestBody["type"]) => {
    switch (t) {
      case "none":
        onChange({ type: "none" });
        break;
      case "json":
        onChange({ type: "json", content: "{\n  \n}" });
        break;
      case "graph_ql":
        onChange({
          type: "graph_ql",
          query: "query {\n  health\n}",
          variables: "{}",
          operation_name: null,
        });
        break;
      case "raw":
        onChange({ type: "raw", content: "", content_type: "text/plain" });
        break;
      case "form_url_encoded":
        onChange({ type: "form_url_encoded", fields: [] });
        break;
      default:
        onChange({ type: "none" });
    }
  };

  return (
    <div className="p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["none", "None"],
              ["json", "JSON"],
              ["graph_ql", "GraphQL"],
              ["form_url_encoded", "Form URL"],
              ["raw", "Raw"],
            ] as [RequestBody["type"], string][]
          ).map(([id, label]) => (
            <Button
              key={id}
              size="xs"
              variant={body.type === id ? "primary" : "ghost"}
              onClick={() => switchBody(id)}
            >
              {label}
            </Button>
          ))}
        </div>
        {body.type === "json" && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              try {
                onChange({
                  type: "json",
                  content: JSON.stringify(JSON.parse(body.content), null, 2),
                });
              } catch {
                // Keep text unchanged if template variables make raw JSON temporarily non-standard
              }
            }}
          >
            <Sparkles className="h-3 w-3" />
            Prettify
          </Button>
        )}
      </div>

      {body.type === "json" && (
        <CodeEditor
          value={body.content}
          onChange={(content) => onChange({ type: "json", content })}
          language="json"
          variables={variables}
          minHeight="240px"
          maxHeight="460px"
          ariaLabel="JSON request body"
          onSubmit={onSubmit}
        />
      )}

      {body.type === "raw" && (
        <div className="space-y-2">
          <Input
            value={body.content_type}
            onChange={(e) => onChange({ ...body, content_type: e.target.value })}
            placeholder="Content-Type (e.g. text/xml, text/plain)"
            className="max-w-xs font-mono"
          />
          <CodeEditor
            value={body.content}
            onChange={(content) => onChange({ ...body, content })}
            language="plain"
            variables={variables}
            minHeight="200px"
            maxHeight="420px"
            ariaLabel="Raw request body"
            onSubmit={onSubmit}
          />
        </div>
      )}

      {body.type === "graph_ql" && (
        <div className="grid grid-cols-1 gap-2.5">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-fg-muted">
              GraphQL Query
            </label>
            <CodeEditor
              value={body.query}
              onChange={(query) => onChange({ ...body, query })}
              language="graphql"
              variables={variables}
              minHeight="160px"
              maxHeight="280px"
              ariaLabel="GraphQL query editor"
              onSubmit={onSubmit}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-fg-muted">
              Variables (JSON)
            </label>
            <CodeEditor
              value={body.variables ?? "{}"}
              onChange={(v) => onChange({ ...body, variables: v })}
              language="json"
              variables={variables}
              minHeight="100px"
              maxHeight="200px"
              ariaLabel="GraphQL variables JSON"
              onSubmit={onSubmit}
            />
          </div>
        </div>
      )}

      {body.type === "form_url_encoded" && (
        <KeyValueEditor
          items={body.fields}
          onChange={(fields) => onChange({ type: "form_url_encoded", fields })}
          keyPlaceholder="Field"
          valuePlaceholder="Value"
        />
      )}
    </div>
  );
}

function AssertionsEditor({
  assertions,
  onChange,
}: {
  assertions: Assertion[];
  onChange: (next: Assertion[]) => void;
}) {
  const addAssertion = () => {
    onChange([
      ...assertions,
      {
        name: "Status 200",
        target: "status",
        operator: "eq",
        expected: 200,
        enabled: true,
      },
    ]);
  };

  const update = (idx: number, patch: Partial<Assertion>) => {
    onChange(assertions.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  return (
    <div className="p-3 space-y-2.5">
      <p className="text-xs text-fg-muted">
        Zero-code declarative checks saved directly in your Git `.toml` file — no JavaScript required for common tests.
      </p>
      <div className="space-y-2">
        {assertions.map((a, idx) => (
          <div
            key={idx}
            className="grid grid-cols-[20px_130px_110px_100px_1fr_28px] items-center gap-1.5 rounded-[8px] border border-border-subtle bg-surface-1 p-2"
          >
            <input
              type="checkbox"
              checked={a.enabled}
              onChange={(e) => update(idx, { enabled: e.target.checked })}
              className="accent-amber-500 cursor-pointer"
            />
            <select
              value={a.target}
              onChange={(e) => update(idx, { target: e.target.value as AssertionTarget })}
              className="h-7 rounded-[5px] border border-border-subtle bg-surface-2 px-1.5 text-xs text-fg-primary"
            >
              <option value="status">Status Code</option>
              <option value="response_time_ms">Latency (ms)</option>
              <option value="json_path">JSONPath</option>
              <option value="header">Header</option>
              <option value="body_contains">Body Contains</option>
              <option value="json_schema">JSON Schema</option>
              <option value="regex">Regex</option>
            </select>
            <Input
              value={a.path ?? ""}
              onChange={(e) => update(idx, { path: e.target.value || null })}
              placeholder={a.target === "json_path" ? "$.data.id" : "path / header"}
              className="h-7 font-mono text-xs"
            />
            <select
              value={a.operator}
              onChange={(e) => update(idx, { operator: e.target.value as AssertionOperator })}
              className="h-7 rounded-[5px] border border-border-subtle bg-surface-2 px-1.5 text-xs text-fg-primary"
            >
              <option value="eq">equals</option>
              <option value="neq">not equals</option>
              <option value="lt">&lt;</option>
              <option value="lte">&lt;=</option>
              <option value="gt">&gt;</option>
              <option value="contains">contains</option>
              <option value="exists">exists</option>
              <option value="matches">regex</option>
              <option value="valid_schema">valid schema</option>
            </select>
            <Input
              value={a.expected !== undefined && a.expected !== null ? String(a.expected) : ""}
              onChange={(e) => {
                const raw = e.target.value;
                const num = Number(raw);
                const val =
                  raw !== "" && !Number.isNaN(num) && (a.target === "status" || a.target === "response_time_ms")
                    ? num
                    : raw;
                update(idx, { expected: val });
              }}
              placeholder="Expected value"
              className="h-7 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => onChange(assertions.filter((_, i) => i !== idx))}
              className="flex h-7 w-7 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <Button variant="secondary" size="xs" onClick={addAssertion}>
        <Plus className="h-3.5 w-3.5" />
        Add Declarative Assertion
      </Button>
    </div>
  );
}
