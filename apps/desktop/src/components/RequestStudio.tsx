import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  Folder,
  GitCompare,
  Play,
  Save,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { formatIpcError } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type {
  CodegenTarget,
  DiffReport,
  ExecutionOutcome,
  HttpMethod,
  HttpRequestSpec,
  SavedRequest,
} from "../lib/types";
import type { VariableSuggestion } from "../lib/variableSuggestions";
import { CodeEditor } from "./CodeEditor";
import { KeyValueEditor } from "./KeyValueEditor";
import {
  AssertionsEditor,
  AuthEditor,
  BodyEditor,
  RequestSettingsEditor,
} from "./request-studio/RequestSubEditors";
import { Button, Input, StatusBadge, Tabs } from "./ui/primitives";
import { VariableUrlInput } from "./VariableUrlInput";

const METHODS: HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
];

interface RequestStudioProps {
  request: SavedRequest;
  collectionId: string | null;
  collectionLabel?: string;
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
  collectionLabel,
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
  const [reqTab, setReqTab] = useState("body");
  const [codegenTarget, setCodegenTarget] = useState<CodegenTarget>("curl");
  const [codegenText, setCodegenText] = useState<string>("");
  const [codegenCopied, setCodegenCopied] = useState(false);
  const [diffReport, setDiffReport] = useState<DiffReport | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const inFlightRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const http: HttpRequestSpec = useMemo(
    () => ({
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
    }),
    [request.http]
  );
  const assertions = request.assertions ?? [];

  const updateHttp = (patch: Partial<HttpRequestSpec>) => {
    onChangeRequest({ ...request, http: { ...http, ...patch } });
  };

  const handleSend = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setExecState({ status: "loading" });
    setDiffReport(null);
    setDiffErr(null);
    try {
      const outcome = await kestrelIpc.httpExecute({
        request,
        collection_id: collectionId,
        environment_name: activeEnvName,
      });
      setExecState({ status: "success", outcome });
      onExecuted(outcome);
    } catch (err: unknown) {
      setExecState({ status: "error", message: formatIpcError(err) });
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleGenerateCode = async (target: CodegenTarget) => {
    setCodegenTarget(target);
    try {
      const snippet = await kestrelIpc.generateCode(http, target);
      setCodegenText(snippet);
    } catch (e) {
      setCodegenText(`// Snippet generation failed: ${formatIpcError(e)}`);
    }
  };

  // Auto-refresh generated client snippet when viewing the Code tab
  useEffect(() => {
    if (reqTab !== "code") return;
    let active = true;
    void kestrelIpc
      .generateCode(http, codegenTarget)
      .then((snippet) => {
        if (active) setCodegenText(snippet);
      })
      .catch((e) => {
        if (active) setCodegenText(`// Snippet generation failed: ${formatIpcError(e)}`);
      });
    return () => {
      active = false;
    };
  }, [reqTab, http, codegenTarget]);

  const handleRunDiff = async () => {
    if (execState.status !== "success" || !previousBodyForDiff) return;
    setDiffErr(null);
    try {
      const rep = await kestrelIpc.diffResponses(
        previousBodyForDiff,
        execState.outcome.response.body_text
      );
      setDiffReport(rep);
    } catch (e) {
      setDiffReport(null);
      setDiffErr(formatIpcError(e));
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
    ? (activeOutcome.assertions ?? []).length + (activeOutcome.script_tests ?? []).length
    : 0;
  const passedChecks = activeOutcome
    ? (activeOutcome.assertions ?? []).filter((a) => a.passed).length +
      (activeOutcome.script_tests ?? []).filter((t) => t.passed).length
    : 0;

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Top Request Execution Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-surface-1 px-3 py-2.5 shrink-0">
        {collectionLabel && (
          <span
            title={`Location: ${collectionLabel}`}
            className="hidden xl:inline-flex items-center gap-1 max-w-[160px] rounded-[5px] border border-border-subtle bg-surface-2 px-2 py-1 font-mono text-[10px] text-fg-muted truncate"
          >
            <Folder className="h-3 w-3 text-accent shrink-0" aria-hidden="true" />
            <span className="truncate">{collectionLabel}</span>
          </span>
        )}
        <Input
          value={request.name}
          onChange={(e) => onChangeRequest({ ...request, name: e.target.value })}
          aria-label="Request name"
          className="w-40 font-medium bg-transparent border-transparent hover:border-border-subtle focus-visible:bg-surface-2"
        />
        <div className="flex flex-1 min-w-[260px] items-center rounded-[7px] border border-border-subtle bg-surface-2 focus-within:border-accent transition-colors">
          <select
            value={http.method}
            onChange={(e) => updateHttp({ method: e.target.value as HttpMethod })}
            aria-label="HTTP Method"
            className="h-8 bg-transparent pl-2.5 pr-1 font-mono text-xs font-bold text-accent cursor-pointer"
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
        {!http.settings.verify_tls && (
          <span
            title="TLS certificate verification disabled for this request"
            className="inline-flex items-center gap-1 rounded-[5px] border border-warning/40 bg-warning/10 px-1.5 py-1 font-mono text-[10px] font-semibold text-warning"
          >
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            TLS OFF
          </span>
        )}
        <Button
          variant="primary"
          size="md"
          onClick={() => void handleSend()}
          disabled={execState.status === "loading"}
          title="Send Request (⌘Enter)"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          {execState.status === "loading" ? "Sending..." : "Send"}
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={() => void onSave()}
          title="Save .toml to Git workspace (⌘S)"
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          Save
        </Button>
      </div>

      {/* Main Split Workspace */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-border-subtle">
        {/* Request Editor Pane */}
        <Tabs value={reqTab} onValueChange={setReqTab} className="min-h-0 bg-canvas">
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
            <Tabs.Trigger value="settings">Settings</Tabs.Trigger>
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
              onChange={(nextAssertions) =>
                onChangeRequest({ ...request, assertions: nextAssertions })
              }
            />
          </Tabs.Content>

          <Tabs.Content value="scripts">
            <div className="p-3 space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-fg-secondary">
                    Pre-request Script{" "}
                    <span className="text-fg-muted">
                      (Boa ES2023 · type pm. for autocomplete)
                    </span>
                  </span>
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
                  <span className="text-xs font-medium text-fg-secondary">
                    Post-response Test Script{" "}
                    <span className="text-fg-muted">(pm.test / pm.expect / pm.response)</span>
                  </span>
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
                  placeholder={
                    "pm.test('Status 200', function () {\n  pm.response.to.have.status(200);\n});"
                  }
                  ariaLabel="Post-response script editor"
                  onSubmit={() => void handleSend()}
                />
              </div>
            </div>
          </Tabs.Content>

          <Tabs.Content value="settings">
            <RequestSettingsEditor
              settings={http.settings}
              onChange={(settings) => updateHttp({ settings })}
            />
          </Tabs.Content>

          <Tabs.Content value="code">
            <div className="p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                      <Code2 className="h-3 w-3" aria-hidden="true" />
                      {label}
                    </Button>
                  ))}
                </div>
                {codegenText && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(codegenText)
                        .then(() => {
                          setCodegenCopied(true);
                          setTimeout(() => setCodegenCopied(false), 1200);
                        })
                        .catch(() => {});
                    }}
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    {codegenCopied ? "Copied" : "Copy Snippet"}
                  </Button>
                )}
              </div>
              <pre className="rounded-[8px] border border-border-subtle bg-surface-1 p-3 font-mono text-xs text-fg-primary overflow-x-auto whitespace-pre-wrap">
                {codegenText || "Generating snippet..."}
              </pre>
            </div>
          </Tabs.Content>
        </Tabs>

        {/* Response Inspector Pane */}
        <div className="flex flex-col min-h-0 bg-canvas">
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
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3 w-3" aria-hidden="true" />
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
                  void navigator.clipboard
                    .writeText(formattedResponseBody)
                    .then(() => {
                      setCopied(true);
                      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1200);
                    })
                    .catch(() => {});
                }}
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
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
                  Press{" "}
                  <kbd className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">
                    ⌘Enter
                  </kbd>{" "}
                  or click <strong>Send</strong>. Pre-request scripts, variable interpolation, HTTP
                  execution, <code className="font-mono">pm.test</code> checks, and declarative
                  assertions run natively in Rust.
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
              <div
                role="alert"
                className="rounded-[8px] border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger"
              >
                <p className="font-semibold">Request Failed</p>
                <p className="mt-1 font-mono whitespace-pre-wrap">{execState.message}</p>
              </div>
            </div>
          )}

          {activeOutcome && (
            <Tabs defaultValue="body" className="flex-1 min-h-0">
              <Tabs.List className="bg-surface-1">
                <Tabs.Trigger value="body">Body</Tabs.Trigger>
                <Tabs.Trigger value="headers" badge={(activeOutcome.response.headers ?? []).length}>
                  Headers
                </Tabs.Trigger>
                <Tabs.Trigger value="cookies" badge={(activeOutcome.response.cookies ?? []).length}>
                  Cookies
                </Tabs.Trigger>
                <Tabs.Trigger value="tests" badge={totalChecks}>
                  Checks &amp; Tests
                </Tabs.Trigger>
                <Tabs.Trigger value="console" badge={(activeOutcome.console_logs ?? []).length}>
                  Console
                </Tabs.Trigger>
                <Tabs.Trigger value="diff">Diff</Tabs.Trigger>
              </Tabs.List>

              <Tabs.Content value="body" className="p-3 space-y-2">
                {activeOutcome.response.body_is_binary && (
                  <div className="rounded-[6px] border border-info/35 bg-info/10 px-3 py-1.5 text-xs text-info">
                    Binary response payload ({activeOutcome.response.size.body_bytes} bytes ·{" "}
                    {activeOutcome.response.content_type ?? "application/octet-stream"}).
                  </div>
                )}
                <CodeEditor
                  value={formattedResponseBody || "<empty body>"}
                  language={
                    !activeOutcome.response.body_is_binary &&
                    (activeOutcome.response.content_type?.includes("json") ||
                      formattedResponseBody.trimStart().startsWith("{") ||
                      formattedResponseBody.trimStart().startsWith("["))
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
                  {(activeOutcome.response.headers ?? []).map((h, i) => (
                    <div
                      key={`${h.name}-${i}`}
                      className="grid grid-cols-[180px_1fr] gap-2 bg-surface-1 px-3 py-1.5 font-mono text-xs"
                    >
                      <span className="text-fg-secondary font-medium truncate">{h.name}</span>
                      <span className="text-fg-primary break-all">{h.value}</span>
                    </div>
                  ))}
                </div>
              </Tabs.Content>

              <Tabs.Content value="cookies" className="p-3">
                {(activeOutcome.response.cookies ?? []).length === 0 ? (
                  <p className="text-xs text-fg-muted p-2">No Set-Cookie headers returned.</p>
                ) : (
                  <div className="rounded-[8px] border border-border-subtle overflow-hidden divide-y divide-border-subtle">
                    {(activeOutcome.response.cookies ?? []).map((c, i) => (
                      <div key={`${c.name}-${i}`} className="bg-surface-1 px-3 py-2 font-mono text-xs">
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
                    No declarative assertions or <code className="font-mono">pm.test()</code>{" "}
                    scripts configured for this request.
                  </p>
                )}
                {(activeOutcome.assertions ?? []).map((a, i) => (
                  <div
                    key={`a-${i}`}
                    className={cn(
                      "rounded-[8px] border px-3 py-2 text-xs",
                      a.passed ? "border-success/30 bg-success/8" : "border-danger/35 bg-danger/10"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-fg-primary flex items-center gap-1.5">
                        {a.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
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
                {(activeOutcome.script_tests ?? []).map((t, i) => (
                  <div
                    key={`t-${i}`}
                    className={cn(
                      "rounded-[8px] border px-3 py-2 text-xs",
                      t.passed ? "border-success/30 bg-success/8" : "border-danger/35 bg-danger/10"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-fg-primary flex items-center gap-1.5">
                        {t.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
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
                {(activeOutcome.console_logs ?? []).length === 0 ? (
                  <p className="text-xs text-fg-muted p-2">No script console output.</p>
                ) : (
                  (activeOutcome.console_logs ?? []).map((entry, idx) => (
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
                    <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                    Compute Structural Diff
                  </Button>
                </div>
                {diffErr && (
                  <p role="alert" className="font-mono text-xs text-danger">
                    {diffErr}
                  </p>
                )}
                {!previousBodyForDiff && (
                  <p className="text-xs text-fg-muted">
                    Send this request at least twice to compare responses side by side.
                  </p>
                )}
                {diffReport && (
                  <div className="space-y-2">
                    {diffReport.identical ? (
                      <div className="rounded-[8px] border border-success/30 bg-success/10 p-3 text-xs text-success">
                        Responses are identical.
                      </div>
                    ) : diffReport.is_json ? (
                      <div className="rounded-[8px] border border-border-subtle bg-surface-1 p-2 font-mono text-xs space-y-1">
                        {(diffReport.json_changes ?? []).map((c, idx) => (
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
                    ) : (
                      <div className="rounded-[8px] border border-border-subtle bg-surface-1 p-2 font-mono text-xs overflow-auto">
                        {(diffReport.text_lines ?? []).map((line, idx) => (
                          <div
                            key={idx}
                            className={cn(
                              "px-2 py-0.5 whitespace-pre-wrap break-all",
                              line.tag === "added"
                                ? "bg-success/10 text-success"
                                : line.tag === "removed"
                                ? "bg-danger/10 text-danger"
                                : "text-fg-secondary"
                            )}
                          >
                            {line.tag === "added" ? "+ " : line.tag === "removed" ? "- " : "  "}
                            {line.content}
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
