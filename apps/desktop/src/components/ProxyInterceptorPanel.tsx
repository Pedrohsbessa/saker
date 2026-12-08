import { ArrowUpRight, BookmarkPlus, Power, Search, Shield, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { cn } from "../lib/cn";
import { clampInt, formatIpcError, generateId } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type {
  CapturedExchange,
  HttpMethod,
  ProxyStatusDto,
  SavedRequest,
  Workspace,
} from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { Button, Input, MethodBadge, StatusBadge, Tabs } from "./ui/primitives";

const ALLOWED_METHODS: readonly HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
];

interface ProxyInterceptorPanelProps {
  workspace: Workspace;
  onWorkspaceUpdated: (ws: Workspace) => void;
  onOpenInRequestStudio: (req: SavedRequest) => void;
}

export function ProxyInterceptorPanel({
  workspace,
  onWorkspaceUpdated,
  onOpenInRequestStudio,
}: ProxyInterceptorPanelProps) {
  const [port, setPort] = useState(8888);
  const [targetBaseUrl, setTargetBaseUrl] = useState("");
  const [status, setStatus] = useState<ProxyStatusDto>({
    running: false,
    proxy_url: null,
    target_base_url: null,
  });
  const [captures, setCaptures] = useState<CapturedExchange[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [saveColSlug, setSaveColSlug] = useState(workspace.collections[0]?.slug ?? "captured");
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const portId = useId();
  const targetId = useId();

  const effectiveSaveCol = useMemo(() => {
    if (workspace.collections.some((c) => c.slug === saveColSlug)) {
      return saveColSlug;
    }
    return workspace.collections[0]?.slug ?? "captured";
  }, [workspace.collections, saveColSlug]);

  useEffect(() => {
    void kestrelIpc.proxyStatus().then(setStatus).catch(() => {});
    void kestrelIpc.proxyListCaptures().then(setCaptures).catch(() => {});
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const onProxyCapture = useCallback((cap: CapturedExchange) => {
    setCaptures((prev) => [cap, ...prev].slice(0, 500));
  }, []);
  useTauriEvent(kestrelIpc.onProxyCapture, onProxyCapture);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return captures;
    return captures.filter(
      (c) =>
        c.url.toLowerCase().includes(q) ||
        c.method.toLowerCase().includes(q) ||
        String(c.status).includes(q)
    );
  }, [captures, filter]);

  const selected = useMemo(
    () => filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  const toggleProxy = async () => {
    setErr(null);
    try {
      if (status.running) {
        const s = await kestrelIpc.proxyStop();
        setStatus(s);
      } else {
        const s = await kestrelIpc.proxyStart({
          host: "127.0.0.1",
          port: clampInt(port, 1024, 65535, 8888),
          target_base_url: targetBaseUrl.trim() ? targetBaseUrl.trim() : null,
        });
        setStatus(s);
      }
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const clearAll = async () => {
    setErr(null);
    try {
      await kestrelIpc.proxyClearCaptures();
      setCaptures([]);
      setSelectedId(null);
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const saveSelectedToCollection = async (cap: CapturedExchange) => {
    setErr(null);
    try {
      const ws = await kestrelIpc.proxySaveCapture(cap, effectiveSaveCol || "captured");
      onWorkspaceUpdated(ws);
      setNotice(`Saved '${cap.method} ${cap.url}' to collection '${effectiveSaveCol}'`);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2500);
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const openCaptureInStudio = (cap: CapturedExchange) => {
    const reqHeaders = cap.request_headers ?? [];
    const headers = reqHeaders
      .filter(
        ([k]) =>
          !["host", "content-length", "connection", "proxy-connection"].includes(k.toLowerCase())
      )
      .map(([key, value]) => ({ key, value, enabled: true }));

    const isJson =
      reqHeaders.some(
        ([k, v]) => k.toLowerCase() === "content-type" && v.toLowerCase().includes("json")
      ) || cap.request_body.trimStart().startsWith("{");

    const upperMethod = cap.method.toUpperCase();
    const safeMethod: HttpMethod = ALLOWED_METHODS.includes(upperMethod as HttpMethod)
      ? (upperMethod as HttpMethod)
      : "GET";

    const req: SavedRequest = {
      version: 1,
      id: generateId("cap"),
      name: `${safeMethod} ${cap.url.replace(/^https?:\/\/[^/]+/, "") || "/"}`,
      protocol: "http",
      tags: ["captured"],
      sort_order: 99,
      http: {
        method: safeMethod,
        url: cap.url,
        query: [],
        headers,
        auth: { type: "none" },
        body: !cap.request_body
          ? { type: "none" }
          : isJson
          ? { type: "json", content: cap.request_body }
          : { type: "raw", content: cap.request_body, content_type: "text/plain" },
        settings: {
          timeout_ms: 30000,
          follow_redirects: true,
          max_redirects: 10,
          verify_tls: true,
          store_cookies: true,
        },
      },
      assertions: [],
      scripts: {},
    };
    onOpenInRequestStudio(req);
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden bg-canvas p-4 gap-4">
      {/* Control Header */}
      <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 flex flex-wrap items-end justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <Shield className="h-4 w-4 text-accent" aria-hidden="true" />
          <div>
            <h2 className="font-display text-sm font-semibold text-fg-primary">
              HTTP Proxy Interceptor
            </h2>
            <p className="text-[11px] text-fg-muted">
              {status.running
                ? `Intercepting on ${status.proxy_url} (${
                    status.target_base_url
                      ? `Reverse -> ${status.target_base_url}`
                      : `Set HTTP_PROXY=${status.proxy_url}`
                  })`
                : "Capture live HTTP traffic via Forward HTTP_PROXY or transparent Reverse Proxy and replay in 1 click"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={portId} className="mb-1 block text-[10px] text-fg-muted">
              Port
            </label>
            <Input
              id={portId}
              type="number"
              min={1024}
              max={65535}
              value={port}
              disabled={status.running}
              onChange={(e) => setPort(clampInt(e.target.value, 1024, 65535, 8888))}
              className="w-20 font-mono tabular-nums"
            />
          </div>
          <div>
            <label htmlFor={targetId} className="mb-1 block text-[10px] text-fg-muted">
              Reverse Target (optional — blank for HTTP_PROXY)
            </label>
            <Input
              id={targetId}
              value={targetBaseUrl}
              disabled={status.running}
              onChange={(e) => setTargetBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:4010"
              className="w-56 font-mono"
            />
          </div>
          <Button
            variant={status.running ? "danger" : "primary"}
            size="md"
            onClick={() => void toggleProxy()}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            {status.running ? "Stop Proxy" : "Start Proxy"}
          </Button>
        </div>
      </div>

      {err && (
        <div
          role="alert"
          className="rounded-[8px] border border-danger/35 bg-danger/10 p-2.5 font-mono text-xs text-danger shrink-0"
        >
          {err}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-[8px] border border-success/35 bg-success/10 p-2.5 text-xs text-success shrink-0"
        >
          {notice}
        </div>
      )}

      {/* Split Capture List + Exchange Inspector */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
        <div className="flex flex-col rounded-[10px] border border-border-subtle bg-surface-1 overflow-hidden min-h-0">
          <div className="flex items-center gap-1.5 border-b border-border-subtle bg-surface-2 p-2 focus-within:ring-2 focus-within:ring-inset focus-within:ring-accent">
            <Search className="h-3.5 w-3.5 text-fg-muted shrink-0" aria-hidden="true" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter URL, method, status..."
              aria-label="Filter captured requests"
              className="flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-muted focus:outline-none"
            />
            <Button
              size="icon"
              variant="ghost"
              onClick={() => void clearAll()}
              title="Clear captures"
              aria-label="Clear captured exchanges"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
          <div className="flex-1 overflow-auto divide-y divide-border-subtle">
            {filtered.length === 0 ? (
              <p className="p-6 text-center text-xs text-fg-muted">
                No captured exchanges yet. Start the proxy and send requests through{" "}
                <code className="font-mono text-fg-secondary">http://127.0.0.1:{port}</code>.
              </p>
            ) : (
              filtered.map((cap) => (
                <button
                  key={cap.id}
                  type="button"
                  onClick={() => setSelectedId(cap.id)}
                  className={cn(
                    "w-full px-3 py-2 text-left text-xs transition-colors cursor-pointer space-y-1",
                    selected?.id === cap.id ? "bg-surface-3" : "hover:bg-surface-2"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <MethodBadge method={cap.method} />
                      <StatusBadge status={cap.status} />
                    </div>
                    <span className="font-mono text-[10px] text-fg-muted tabular-nums">
                      {cap.duration_ms}ms · {cap.response_size_bytes}B
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-fg-primary truncate">{cap.url}</div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Selected Exchange Detail */}
        <div className="flex flex-col rounded-[10px] border border-border-subtle bg-surface-1 overflow-hidden min-h-0">
          {!selected ? (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-fg-muted">
              Select a captured request to inspect headers, payload, response, or save it to a
              collection.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-2 px-3 py-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <MethodBadge method={selected.method} />
                  <StatusBadge status={selected.status} />
                  <span className="font-mono text-xs text-fg-primary truncate">{selected.url}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={effectiveSaveCol}
                    onChange={(e) => setSaveColSlug(e.target.value)}
                    aria-label="Target collection for captured request"
                    className="h-7 rounded-[5px] border border-border-subtle bg-surface-1 px-2 text-xs text-fg-primary"
                  >
                    {workspace.collections.length === 0 ? (
                      <option value="captured">captured (auto-create)</option>
                    ) : (
                      workspace.collections.map((c) => (
                        <option key={c.id} value={c.slug}>
                          {c.name}
                        </option>
                      ))
                    )}
                  </select>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void saveSelectedToCollection(selected)}
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Save to Collection
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => openCaptureInStudio(selected)}
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    Replay in Studio
                  </Button>
                </div>
              </div>

              <Tabs defaultValue="response" className="flex-1 min-h-0">
                <Tabs.List className="bg-surface-1">
                  <Tabs.Trigger value="response">Response Body</Tabs.Trigger>
                  <Tabs.Trigger value="request">Request Body</Tabs.Trigger>
                  <Tabs.Trigger value="req-headers" badge={(selected.request_headers ?? []).length}>
                    Req Headers
                  </Tabs.Trigger>
                  <Tabs.Trigger
                    value="resp-headers"
                    badge={(selected.response_headers ?? []).length}
                  >
                    Resp Headers
                  </Tabs.Trigger>
                </Tabs.List>

                <Tabs.Content value="response" className="p-3">
                  <CodeEditor
                    value={tryPrettify(selected.response_body) || "<empty response>"}
                    language={selected.response_body.trimStart().startsWith("{") ? "json" : "plain"}
                    readOnly
                    showJsonStatus={false}
                    minHeight="260px"
                    maxHeight="520px"
                    ariaLabel="Captured response body"
                  />
                </Tabs.Content>

                <Tabs.Content value="request" className="p-3">
                  <CodeEditor
                    value={tryPrettify(selected.request_body) || "<empty request body>"}
                    language={selected.request_body.trimStart().startsWith("{") ? "json" : "plain"}
                    readOnly
                    showJsonStatus={false}
                    minHeight="260px"
                    maxHeight="520px"
                    ariaLabel="Captured request body"
                  />
                </Tabs.Content>

                <Tabs.Content value="req-headers" className="p-3">
                  <HeaderList headers={selected.request_headers ?? []} />
                </Tabs.Content>

                <Tabs.Content value="resp-headers" className="p-3">
                  <HeaderList headers={selected.response_headers ?? []} />
                </Tabs.Content>
              </Tabs>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function HeaderList({ headers }: { headers: [string, string][] }) {
  return (
    <div className="rounded-[8px] border border-border-subtle overflow-hidden divide-y divide-border-subtle">
      {headers.map(([k, v], i) => (
        <div
          key={`${k}-${i}`}
          className="grid grid-cols-[180px_1fr] gap-2 bg-surface-2/50 px-3 py-1.5 font-mono text-xs"
        >
          <span className="font-medium text-fg-secondary truncate">{k}</span>
          <span className="text-fg-primary break-all">{v}</span>
        </div>
      ))}
    </div>
  );
}

function tryPrettify(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
