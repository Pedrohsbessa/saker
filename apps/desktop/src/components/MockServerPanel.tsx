import { Plus, Power, Server, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { clampInt, formatIpcError } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type { MockHitLog, MockRoute, MockStatusDto } from "../lib/types";
import { DYNAMIC_VARIABLES, type VariableSuggestion } from "../lib/variableSuggestions";
import { CodeEditor } from "./CodeEditor";
import { Button, Input, MethodBadge, StatusBadge } from "./ui/primitives";

const MOCK_VARIABLES = new Map<string, VariableSuggestion>([
  ...DYNAMIC_VARIABLES.map(
    (d): [string, VariableSuggestion] => [
      d.key,
      { key: d.key, value: d.sample, scope: "dynamic", isSecret: false, detail: d.detail },
    ]
  ),
  [
    "param.id",
    {
      key: "param.id",
      value: "<path-param>",
      scope: "environment",
      isSecret: false,
      detail: "mock · Captured {id} route parameter",
    },
  ],
]);

const DEFAULT_ROUTES: MockRoute[] = [
  {
    id: "m1",
    name: "Health Check",
    method: "GET",
    path: "/api/health",
    status: 200,
    headers: { "X-Powered-By": "Kestrel-Mock" },
    body: '{"status":"ok","service":"kestrel-mock","timestamp":"{{$isoTimestamp}}"}',
    delay_ms: 5,
    enabled: true,
  },
  {
    id: "m2",
    name: "Create Order",
    method: "POST",
    path: "/api/orders",
    status: 201,
    headers: {},
    body: '{"orderId":"ord_{{$uuid}}","status":"created"}',
    delay_ms: 10,
    enabled: true,
  },
];

export function MockServerPanel() {
  const [port, setPort] = useState(4010);
  const [routes, setRoutes] = useState<MockRoute[]>(DEFAULT_ROUTES);
  const [status, setStatus] = useState<MockStatusDto>({ running: false, base_url: null });
  const [hits, setHits] = useState<MockHitLog[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const portId = useId();

  useEffect(() => {
    void kestrelIpc.mockStatus().then(setStatus).catch(() => {});
  }, []);

  const onMockHit = useCallback((hit: MockHitLog) => {
    setHits((prev) => [hit, ...prev].slice(0, 100));
  }, []);
  useTauriEvent(kestrelIpc.onMockHit, onMockHit);

  const toggleServer = async () => {
    setErr(null);
    try {
      if (status.running) {
        const s = await kestrelIpc.mockStop();
        setStatus(s);
      } else {
        const s = await kestrelIpc.mockStart({
          host: "127.0.0.1",
          port: clampInt(port, 1024, 65535, 4010),
          cors: true,
          routes: routes.map((r) => ({
            ...r,
            status: clampInt(r.status, 100, 599, 200),
            delay_ms: clampInt(r.delay_ms, 0, 30000, 0),
          })),
        });
        setStatus(s);
      }
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const addRoute = () => {
    setRoutes((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}`,
        name: "New Route",
        method: "GET",
        path: "/api/items/{id}",
        status: 200,
        headers: {},
        body: '{"id":"{{param.id}}"}',
        delay_ms: 0,
        enabled: true,
      },
    ]);
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-auto p-4 space-y-4 bg-canvas">
      <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Server className="h-4 w-4 text-accent" aria-hidden="true" />
          <div>
            <h2 className="font-display text-sm font-semibold text-fg-primary">
              Local Axum Mock Server
            </h2>
            <p className="text-[11px] text-fg-muted">
              {status.running
                ? `Listening live on ${status.base_url} (stop & restart to apply route edits)`
                : "Instant zero-cloud mock API with dynamic path params & template variables"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={portId} className="text-xs text-fg-muted">
            Port
          </label>
          <Input
            id={portId}
            type="number"
            min={1024}
            max={65535}
            value={port}
            disabled={status.running}
            onChange={(e) => setPort(clampInt(e.target.value, 1024, 65535, 4010))}
            className="w-24 font-mono tabular-nums"
          />
          <Button
            variant={status.running ? "danger" : "primary"}
            size="md"
            onClick={() => void toggleServer()}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            {status.running ? "Stop Server" : "Start Mock Server"}
          </Button>
        </div>
      </div>

      {err && (
        <div
          role="alert"
          className="rounded-[8px] border border-danger/35 bg-danger/10 p-3 font-mono text-xs text-danger"
        >
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
        {/* Route Editor */}
        <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-3.5 space-y-3 overflow-auto">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
              Routes ({routes.length})
            </h3>
            <Button size="xs" variant="secondary" onClick={addRoute}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Route
            </Button>
          </div>
          {routes.map((r, idx) => (
            <div
              key={r.id}
              className="rounded-[8px] border border-border-subtle bg-surface-2 p-3 space-y-2"
            >
              <div className="grid grid-cols-[82px_1fr_70px_70px_28px] gap-1.5 items-center">
                <select
                  value={r.method}
                  aria-label={`Route ${idx + 1} HTTP method`}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, method: e.target.value } : x))
                    )
                  }
                  className="h-7 rounded-[5px] border border-border-subtle bg-surface-1 px-1.5 font-mono text-xs text-fg-primary"
                >
                  {["GET", "POST", "PUT", "PATCH", "DELETE", "ANY"].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <Input
                  value={r.path}
                  aria-label={`Route ${idx + 1} path`}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, path: e.target.value } : x))
                    )
                  }
                  className="h-7 font-mono text-xs"
                />
                <Input
                  type="number"
                  min={100}
                  max={599}
                  value={r.status}
                  aria-label={`Route ${idx + 1} HTTP status`}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, status: clampInt(e.target.value, 100, 599, 200) } : x
                      )
                    )
                  }
                  className="h-7 font-mono text-xs tabular-nums"
                  title="HTTP Status"
                />
                <Input
                  type="number"
                  min={0}
                  max={30000}
                  value={r.delay_ms}
                  aria-label={`Route ${idx + 1} delay ms`}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, delay_ms: clampInt(e.target.value, 0, 30000, 0) } : x
                      )
                    )
                  }
                  className="h-7 font-mono text-xs tabular-nums"
                  title="Simulated Delay (ms)"
                />
                <button
                  type="button"
                  aria-label={`Delete route ${r.path}`}
                  onClick={() => setRoutes((prev) => prev.filter((_, i) => i !== idx))}
                  className="flex h-7 w-7 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <CodeEditor
                value={r.body}
                onChange={(body) =>
                  setRoutes((prev) => prev.map((x, i) => (i === idx ? { ...x, body } : x)))
                }
                language="json"
                variables={MOCK_VARIABLES}
                minHeight="90px"
                maxHeight="200px"
                ariaLabel={`Mock response body for ${r.path}`}
              />
            </div>
          ))}
        </div>

        {/* Live Traffic Inspector */}
        <div className="rounded-[10px] border border-border-subtle bg-surface-1 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-border-subtle bg-surface-2 px-3.5 py-2 text-xs font-semibold text-fg-secondary">
            <span>Live Incoming Traffic ({hits.length})</span>
            {hits.length > 0 && (
              <Button size="xs" variant="ghost" onClick={() => setHits([])}>
                Clear
              </Button>
            )}
          </div>
          <div className="flex-1 overflow-auto divide-y divide-border-subtle">
            {hits.length === 0 ? (
              <p className="p-6 text-center text-xs text-fg-muted">
                Start the Mock Server and send requests to inspect live traffic here.
              </p>
            ) : (
              hits.map((h) => (
                <div
                  key={h.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MethodBadge method={h.method} />
                    <span className="font-mono text-fg-primary truncate">
                      {h.path}
                      {h.query ? `?${h.query}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 tabular-nums font-mono text-[11px]">
                    <StatusBadge status={h.status} />
                    <span className="text-fg-muted">{h.duration_ms}ms</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
