import { AlertTriangle, ExternalLink, FolderOpen, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { clampInt, formatIpcError } from "../../lib/formatError";
import { kestrelIpc } from "../../lib/ipc";
import type {
  Assertion,
  AssertionOperator,
  AssertionTarget,
  AuthConfig,
  MultipartField,
  RequestBody,
  RequestSettings,
} from "../../lib/types";
import type { VariableSuggestion } from "../../lib/variableSuggestions";
import { CodeEditor } from "../CodeEditor";
import { KeyValueEditor } from "../KeyValueEditor";
import { Button, Input } from "../ui/primitives";

export function AuthEditor({
  auth,
  onChange,
}: {
  auth: AuthConfig;
  onChange: (next: AuthConfig) => void;
}) {
  const [pkcePort, setPkcePort] = useState(8914);
  const [pkceSessionId, setPkceSessionId] = useState<string | null>(null);
  const [pkceAuthUrl, setPkceAuthUrl] = useState<string | null>(null);
  const [pkceStatus, setPkceStatus] = useState<string | null>(null);
  const [pkceBusy, setPkceBusy] = useState(false);

  const authRef = useRef(auth);
  const sessionRef = useRef<string | null>(null);
  const strategyId = useId();

  useLayoutEffect(() => {
    authRef.current = auth;
  }, [auth]);

  // Ensure any in-flight OAuth PKCE loopback listener is cancelled cleanly on unmount (Audit M8).
  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        void kestrelIpc.oauthPkceCancel(sessionRef.current).catch(() => {});
        sessionRef.current = null;
      }
    };
  }, []);

  const switchAuth = (kind: AuthConfig["type"]) => {
    switch (kind) {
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
        onChange({ type: "api_key", key: "X-API-Key", value: "{{api_token}}", location: "header" });
        break;
      case "o_auth2_client_credentials":
        onChange({
          type: "o_auth2_client_credentials",
          token_url: "https://auth.example.com/oauth/token",
          client_id: "",
          client_secret: "{{oauth_secret}}",
          scope: null,
          audience: null,
        });
        break;
      case "o_auth2_auth_code_pkce":
        onChange({
          type: "o_auth2_auth_code_pkce",
          auth_url: "https://auth.example.com/authorize",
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
        callback_port: clampInt(pkcePort, 1024, 65535, 8914),
        timeout_secs: 180,
      });
      sessionRef.current = start.session_id;
      setPkceSessionId(start.session_id);
      setPkceAuthUrl(start.authorization_url);
      setPkceStatus(`Listening on ${start.redirect_uri} — authorize in your browser.`);

      try {
        await kestrelIpc.openExternalUrl(start.authorization_url);
      } catch {
        // User can still click the open button or copy the authorization URL below
      }

      const token = await kestrelIpc.oauthPkceWait(start.session_id);
      sessionRef.current = null;
      setPkceSessionId(null);

      // Use latest authRef so edits made while waiting are never overwritten (Audit #15)
      if (authRef.current.type === "o_auth2_auth_code_pkce") {
        onChange({
          ...authRef.current,
          access_token: token.access_token,
          refresh_token: token.refresh_token ?? authRef.current.refresh_token ?? null,
        });
      }
      setPkceStatus(
        "Access token acquired via PKCE S256 (kept in session memory; stripped automatically from Git .toml)."
      );
    } catch (e) {
      sessionRef.current = null;
      setPkceSessionId(null);
      setPkceStatus(`PKCE flow error: ${formatIpcError(e)}`);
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
      if (authRef.current.type === "o_auth2_auth_code_pkce") {
        onChange({
          ...authRef.current,
          access_token: token.access_token,
          refresh_token: token.refresh_token ?? authRef.current.refresh_token,
        });
      }
      setPkceStatus("Access token refreshed successfully.");
    } catch (e) {
      setPkceStatus(`Refresh failed: ${formatIpcError(e)}`);
    } finally {
      setPkceBusy(false);
    }
  };

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center gap-2">
        <label htmlFor={strategyId} className="text-xs text-fg-secondary w-24">
          Auth Strategy
        </label>
        <select
          id={strategyId}
          value={auth.type}
          onChange={(e) => switchAuth(e.target.value as AuthConfig["type"])}
          className="h-8 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-primary"
        >
          <option value="none">No Auth</option>
          <option value="inherit">Inherit from Collection</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="api_key">API Key</option>
          <option value="o_auth2_client_credentials">OAuth 2.0 (Client Credentials)</option>
          <option value="o_auth2_auth_code_pkce">OAuth 2.0 (Auth Code + PKCE S256)</option>
        </select>
      </div>

      {auth.type === "bearer" && (
        <div className="grid grid-cols-1 gap-2 max-w-md">
          <Input
            aria-label="Bearer token"
            value={auth.token}
            onChange={(e) => onChange({ ...auth, token: e.target.value })}
            placeholder="Bearer token or {{api_token}}"
            className="font-mono"
          />
          <Input
            aria-label="Bearer prefix"
            value={auth.prefix}
            onChange={(e) => onChange({ ...auth, prefix: e.target.value })}
            placeholder="Prefix (default: Bearer)"
            className="font-mono"
          />
        </div>
      )}

      {auth.type === "basic" && (
        <div className="grid grid-cols-2 gap-2 max-w-md">
          <Input
            aria-label="Basic auth username"
            value={auth.username}
            onChange={(e) => onChange({ ...auth, username: e.target.value })}
            placeholder="Username"
          />
          <Input
            aria-label="Basic auth password"
            type="password"
            value={auth.password}
            onChange={(e) => onChange({ ...auth, password: e.target.value })}
            placeholder="Password or {{secret}}"
          />
        </div>
      )}

      {auth.type === "api_key" && (
        <div className="grid grid-cols-3 gap-2 max-w-lg">
          <Input
            aria-label="API Key header or query name"
            value={auth.key}
            onChange={(e) => onChange({ ...auth, key: e.target.value })}
            placeholder="Key Name"
            className="font-mono"
          />
          <Input
            aria-label="API Key value"
            value={auth.value}
            onChange={(e) => onChange({ ...auth, value: e.target.value })}
            placeholder="Value or {{api_key}}"
            className="font-mono"
          />
          <select
            aria-label="API Key placement"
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
        <div className="grid grid-cols-1 gap-2 max-w-lg">
          <Input
            aria-label="OAuth2 token URL"
            value={auth.token_url}
            onChange={(e) => onChange({ ...auth, token_url: e.target.value })}
            placeholder="Token URL"
            className="font-mono"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              aria-label="OAuth2 client ID"
              value={auth.client_id}
              onChange={(e) => onChange({ ...auth, client_id: e.target.value })}
              placeholder="Client ID"
            />
            <Input
              aria-label="OAuth2 client secret"
              type="password"
              value={auth.client_secret}
              onChange={(e) => onChange({ ...auth, client_secret: e.target.value })}
              placeholder="Client Secret or {{vault_secret}}"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              aria-label="OAuth2 scope"
              value={auth.scope ?? ""}
              onChange={(e) => onChange({ ...auth, scope: e.target.value || null })}
              placeholder="Scope (optional)"
            />
            <Input
              aria-label="OAuth2 audience"
              value={auth.audience ?? ""}
              onChange={(e) => onChange({ ...auth, audience: e.target.value || null })}
              placeholder="Audience (optional)"
            />
          </div>
        </div>
      )}

      {auth.type === "o_auth2_auth_code_pkce" && (
        <div className="grid grid-cols-1 gap-2 max-w-xl">
          <Input
            aria-label="OAuth2 authorization URL"
            value={auth.auth_url}
            onChange={(e) => onChange({ ...auth, auth_url: e.target.value })}
            placeholder="Authorization URL (https://...)"
            className="font-mono"
          />
          <Input
            aria-label="OAuth2 token URL"
            value={auth.token_url}
            onChange={(e) => onChange({ ...auth, token_url: e.target.value })}
            placeholder="Token URL (https://...)"
            className="font-mono"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              aria-label="OAuth2 client ID"
              value={auth.client_id}
              onChange={(e) => onChange({ ...auth, client_id: e.target.value })}
              placeholder="Client ID"
            />
            <Input
              aria-label="OAuth2 client secret"
              type="password"
              value={auth.client_secret ?? ""}
              onChange={(e) => onChange({ ...auth, client_secret: e.target.value || null })}
              placeholder="Client Secret (optional for PKCE)"
            />
          </div>
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <Input
              aria-label="OAuth2 scopes"
              value={auth.scope ?? ""}
              onChange={(e) => onChange({ ...auth, scope: e.target.value || null })}
              placeholder="Scopes (e.g. openid profile email)"
            />
            <Input
              aria-label="OAuth2 callback loopback port"
              type="number"
              min={1024}
              max={65535}
              value={pkcePort}
              onChange={(e) => setPkcePort(clampInt(e.target.value, 1024, 65535, 8914))}
              placeholder="Port 8914"
              className="font-mono tabular-nums"
              title="Local loopback callback port"
            />
          </div>
          <Input
            aria-label="Acquired access token"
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
                  const sid = pkceSessionId;
                  sessionRef.current = null;
                  setPkceSessionId(null);
                  setPkceBusy(false);
                  setPkceStatus("Cancelled OAuth2 PKCE session.");
                  void kestrelIpc.oauthPkceCancel(sid).catch(() => {});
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
            <p
              role="status"
              className="rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] text-fg-secondary"
            >
              {pkceStatus}
            </p>
          )}
          {pkceAuthUrl && (
            <div className="rounded-[6px] border border-accent/30 bg-accent/10 p-2 font-mono text-[11px] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-fg-muted">Authorization URL:</span>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => void kestrelIpc.openExternalUrl(pkceAuthUrl).catch(() => {})}
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  Open in Browser
                </Button>
              </div>
              <div className="break-all text-accent">{pkceAuthUrl}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BodyEditor({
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
  const [prettifyNotice, setPrettifyNotice] = useState<string | null>(null);

  const switchBody = (t: RequestBody["type"]) => {
    setPrettifyNotice(null);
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
      case "multipart":
        onChange({ type: "multipart", fields: [] });
        break;
      case "binary":
        onChange({ type: "binary", file_path: "" });
        break;
    }
  };

  const updateMultipartField = (
    fields: MultipartField[],
    idx: number,
    patch: Partial<MultipartField>
  ) => {
    onChange({
      type: "multipart",
      fields: fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)),
    });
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
              ["multipart", "Multipart"],
              ["binary", "Binary"],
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
                setPrettifyNotice(null);
              } catch (err) {
                setPrettifyNotice(
                  `Cannot prettify: ${err instanceof Error ? err.message : "invalid JSON"}`
                );
              }
            }}
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Prettify
          </Button>
        )}
      </div>

      {prettifyNotice && (
        <p role="alert" className="font-mono text-[11px] text-warning">
          {prettifyNotice}
        </p>
      )}

      {body.type === "json" && (
        <CodeEditor
          value={body.content}
          onChange={(content) => {
            setPrettifyNotice(null);
            onChange({ type: "json", content });
          }}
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
            aria-label="Raw body Content-Type"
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
            <span className="mb-1 block text-[11px] font-medium text-fg-muted">GraphQL Query</span>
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
            <span className="mb-1 block text-[11px] font-medium text-fg-muted">
              Variables (JSON)
            </span>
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

      {body.type === "multipart" && (
        <div className="space-y-2">
          <p className="text-[11px] text-fg-muted">
            Multipart form fields. Any attached local file path is shown explicitly before sending.
          </p>
          <div className="space-y-1.5">
            {(body.fields ?? []).map((f, idx) => (
              <div
                key={idx}
                className="grid grid-cols-[24px_1fr_1fr_auto_28px] items-center gap-1.5 rounded-[6px] border border-border-subtle bg-surface-1 p-2"
              >
                <input
                  type="checkbox"
                  checked={f.enabled}
                  aria-label={`Enable multipart field ${idx + 1}`}
                  onChange={(e) =>
                    updateMultipartField(body.fields, idx, { enabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-500 cursor-pointer"
                />
                <Input
                  value={f.name}
                  aria-label={`Multipart field name ${idx + 1}`}
                  onChange={(e) => updateMultipartField(body.fields, idx, { name: e.target.value })}
                  placeholder="Field name"
                  className="h-7 font-mono text-xs"
                />
                <Input
                  value={f.file_path ? f.file_path : f.value}
                  aria-label={`Multipart field value or file path ${idx + 1}`}
                  onChange={(e) =>
                    updateMultipartField(
                      body.fields,
                      idx,
                      f.file_path
                        ? { file_path: e.target.value || null }
                        : { value: e.target.value }
                    )
                  }
                  placeholder="Text value or pick local file..."
                  className="h-7 font-mono text-xs"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={async () => {
                    const chosen = await kestrelIpc.pickFile("Attach File to Multipart Field", [
                      { name: "All Files", extensions: ["*"] },
                    ]);
                    if (chosen) {
                      updateMultipartField(body.fields, idx, { file_path: chosen, value: "" });
                    }
                  }}
                >
                  <FolderOpen className="h-3 w-3" aria-hidden="true" />
                  File
                </Button>
                <button
                  type="button"
                  aria-label={`Remove multipart field ${idx + 1}`}
                  onClick={() =>
                    onChange({
                      type: "multipart",
                      fields: body.fields.filter((_, i) => i !== idx),
                    })
                  }
                  className="flex h-7 w-7 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              onChange({
                type: "multipart",
                fields: [
                  ...(body.fields ?? []),
                  { name: "", value: "", file_path: null, content_type: null, enabled: true },
                ],
              })
            }
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Multipart Field
          </Button>
        </div>
      )}

      {body.type === "binary" && (
        <div className="space-y-2 rounded-[8px] border border-border-subtle bg-surface-1 p-3">
          <p className="text-xs text-fg-secondary">
            Raw Binary File Upload (reads local file bytes and streams them as the request body):
          </p>
          <div className="flex gap-2">
            <Input
              aria-label="Binary upload file path"
              value={body.file_path}
              onChange={(e) => onChange({ type: "binary", file_path: e.target.value })}
              placeholder="/path/to/payload.bin"
              className="font-mono flex-1"
            />
            <Button
              size="md"
              variant="secondary"
              onClick={async () => {
                const chosen = await kestrelIpc.pickFile("Select Binary Request Payload", [
                  { name: "All Files", extensions: ["*"] },
                ]);
                if (chosen) onChange({ type: "binary", file_path: chosen });
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Browse...
            </Button>
          </div>
          {body.file_path && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-warning">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Will upload local file: {body.file_path}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AssertionsEditor({
  assertions,
  onChange,
}: {
  assertions: Assertion[];
  onChange: (next: Assertion[]) => void;
}) {
  const safeAssertions = assertions ?? [];

  const addAssertion = () => {
    onChange([
      ...safeAssertions,
      {
        name: null,
        target: "status",
        operator: "eq",
        expected: 200,
        enabled: true,
      },
    ]);
  };

  const update = (idx: number, patch: Partial<Assertion>) => {
    onChange(safeAssertions.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  return (
    <div className="p-3 space-y-2.5">
      <p className="text-xs text-fg-muted">
        Zero-code declarative checks saved directly in your Git{" "}
        <code className="font-mono">.toml</code> file — no JavaScript required for common tests.
      </p>
      <div className="space-y-2">
        {safeAssertions.map((a, idx) => {
          const usesPath = a.target === "json_path" || a.target === "header";
          return (
            <div
              key={idx}
              className="rounded-[8px] border border-border-subtle bg-surface-1 p-2 space-y-1.5"
            >
              <div className="grid grid-cols-[24px_128px_100px_1fr_28px] items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={a.enabled}
                  aria-label={`Enable assertion ${idx + 1}`}
                  onChange={(e) => update(idx, { enabled: e.target.checked })}
                  className="h-4 w-4 accent-amber-500 cursor-pointer"
                />
                <select
                  aria-label={`Assertion ${idx + 1} target`}
                  value={a.target}
                  onChange={(e) => update(idx, { target: e.target.value as AssertionTarget })}
                  className="h-7 rounded-[5px] border border-border-subtle bg-surface-2 px-1.5 text-xs text-fg-primary"
                >
                  <option value="status">Status Code</option>
                  <option value="response_time_ms">Latency (ms)</option>
                  <option value="body_size_bytes">Body Size (B)</option>
                  <option value="json_path">JSONPath</option>
                  <option value="header">Header</option>
                  <option value="body_contains">Body Contains</option>
                  <option value="body_equals">Body Equals</option>
                  <option value="json_schema">JSON Schema</option>
                  <option value="regex">Regex</option>
                </select>
                <select
                  aria-label={`Assertion ${idx + 1} operator`}
                  value={a.operator}
                  onChange={(e) => update(idx, { operator: e.target.value as AssertionOperator })}
                  className="h-7 rounded-[5px] border border-border-subtle bg-surface-2 px-1.5 text-xs text-fg-primary"
                >
                  <option value="eq">equals</option>
                  <option value="neq">not equals</option>
                  <option value="lt">&lt;</option>
                  <option value="lte">&lt;=</option>
                  <option value="gt">&gt;</option>
                  <option value="gte">&gt;=</option>
                  <option value="contains">contains</option>
                  <option value="not_contains">not contains</option>
                  <option value="exists">exists</option>
                  <option value="not_exists">not exists</option>
                  <option value="matches">regex</option>
                  <option value="is_type">is type</option>
                  <option value="valid_schema">valid schema</option>
                </select>
                <Input
                  aria-label={`Assertion ${idx + 1} expected value`}
                  value={a.expected !== undefined && a.expected !== null ? String(a.expected) : ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = Number(raw);
                    const isNumericTarget =
                      a.target === "status" ||
                      a.target === "response_time_ms" ||
                      a.target === "body_size_bytes";
                    const val = raw !== "" && !Number.isNaN(num) && isNumericTarget ? num : raw;
                    update(idx, { expected: val });
                  }}
                  placeholder="Expected value"
                  className="h-7 font-mono text-xs"
                />
                <button
                  type="button"
                  aria-label={`Delete assertion ${idx + 1}`}
                  onClick={() => onChange(safeAssertions.filter((_, i) => i !== idx))}
                  className="flex h-7 w-7 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pl-7">
                <Input
                  aria-label={`Assertion ${idx + 1} label`}
                  value={a.name ?? ""}
                  onChange={(e) => update(idx, { name: e.target.value || null })}
                  placeholder="Optional check label (auto-generated if blank)"
                  className="h-6 text-[11px]"
                />
                {usesPath && (
                  <Input
                    aria-label={`Assertion ${idx + 1} path or header`}
                    value={a.path ?? ""}
                    onChange={(e) => update(idx, { path: e.target.value || null })}
                    placeholder={a.target === "json_path" ? "$.data.id" : "content-type"}
                    className="h-6 font-mono text-[11px]"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <Button variant="secondary" size="xs" onClick={addAssertion}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        Add Declarative Assertion
      </Button>
    </div>
  );
}

export function RequestSettingsEditor({
  settings,
  onChange,
}: {
  settings: RequestSettings;
  onChange: (next: RequestSettings) => void;
}) {
  const timeoutId = useId();
  const maxRedirId = useId();
  const proxyId = useId();

  return (
    <div className="p-3 space-y-3 max-w-lg">
      {!settings.verify_tls && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 text-xs text-warning"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          TLS certificate verification is disabled for this request (use only for local dev/self-signed servers).
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={timeoutId} className="mb-1 block text-xs text-fg-secondary">
            Timeout (ms)
          </label>
          <Input
            id={timeoutId}
            type="number"
            min={500}
            max={600000}
            value={settings.timeout_ms}
            onChange={(e) =>
              onChange({
                ...settings,
                timeout_ms: clampInt(e.target.value, 500, 600000, 30000),
              })
            }
            className="font-mono tabular-nums"
          />
        </div>
        <div>
          <label htmlFor={maxRedirId} className="mb-1 block text-xs text-fg-secondary">
            Max Redirects
          </label>
          <Input
            id={maxRedirId}
            type="number"
            min={0}
            max={50}
            value={settings.max_redirects}
            onChange={(e) =>
              onChange({
                ...settings,
                max_redirects: clampInt(e.target.value, 0, 50, 10),
              })
            }
            className="font-mono tabular-nums"
          />
        </div>
      </div>

      <div>
        <label htmlFor={proxyId} className="mb-1 block text-xs text-fg-secondary">
          Per-Request Proxy URL (optional)
        </label>
        <Input
          id={proxyId}
          value={settings.proxy_url ?? ""}
          onChange={(e) => onChange({ ...settings, proxy_url: e.target.value || null })}
          placeholder="http://127.0.0.1:8888"
          className="font-mono"
        />
      </div>

      <div className="space-y-2 pt-1">
        <label className="flex items-center gap-2 text-xs text-fg-primary cursor-pointer">
          <input
            type="checkbox"
            checked={settings.verify_tls}
            onChange={(e) => onChange({ ...settings, verify_tls: e.target.checked })}
            className="h-4 w-4 accent-amber-500"
          />
          Verify TLS / SSL certificates
        </label>
        <label className="flex items-center gap-2 text-xs text-fg-primary cursor-pointer">
          <input
            type="checkbox"
            checked={settings.follow_redirects}
            onChange={(e) => onChange({ ...settings, follow_redirects: e.target.checked })}
            className="h-4 w-4 accent-amber-500"
          />
          Follow HTTP redirects automatically
        </label>
        <label className="flex items-center gap-2 text-xs text-fg-primary cursor-pointer">
          <input
            type="checkbox"
            checked={settings.store_cookies}
            onChange={(e) => onChange({ ...settings, store_cookies: e.target.checked })}
            className="h-4 w-4 accent-amber-500"
          />
          Store &amp; reuse session cookies
        </label>
      </div>
    </div>
  );
}
