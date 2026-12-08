import { Plus, Power, Server, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { kestrelIpc } from "../lib/ipc";
import type { MockHitLog, MockRoute, MockStatusDto } from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { DYNAMIC_VARIABLES, type VariableSuggestion } from "../lib/variableSuggestions";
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

  useEffect(() => {
    void kestrelIpc.mockStatus().then(setStatus);
    let unlisten: (() => void) | undefined;
    void kestrelIpc
      .onMockHit((hit) => {
        setHits((prev) => [hit, ...prev].slice(0, 100));
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, []);

  const toggleServer = async () => {
    setErr(null);
    try {
      if (status.running) {
        const s = await kestrelIpc.mockStop();
        setStatus(s);
      } else {
        const s = await kestrelIpc.mockStart({
          host: "127.0.0.1",
          port,
          cors: true,
          routes,
        });
        setStatus(s);
      }
    } catch (e) {
      setErr(String(e));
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
          <Server className="h-4 w-4 text-accent" />
          <div>
            <h2 className="font-display text-sm font-semibold text-fg-primary">
              Local Axum Mock Server
            </h2>
            <p className="text-[11px] text-fg-muted">
              {status.running
                ? `Listening live on ${status.base_url}`
                : "Instant zero-cloud mock API with dynamic path params & template variables"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-fg-muted">Port</label>
          <Input
            type="number"
            value={port}
            disabled={status.running}
            onChange={(e) => setPort(Number(e.target.value))}
            className="w-24 font-mono tabular-nums"
          />
          <Button
            variant={status.running ? "danger" : "primary"}
            size="md"
            onClick={() => void toggleServer()}
          >
            <Power className="h-3.5 w-3.5" />
            {status.running ? "Stop Server" : "Start Mock Server"}
          </Button>
        </div>
      </div>

      {err && (
        <div className="rounded-[8px] border border-danger/35 bg-danger/10 p-3 font-mono text-xs text-danger">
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
              <Plus className="h-3.5 w-3.5" />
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
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, path: e.target.value } : x))
                    )
                  }
                  className="h-7 font-mono text-xs"
                />
                <Input
                  type="number"
                  value={r.status}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, status: Number(e.target.value) } : x))
                    )
                  }
                  className="h-7 font-mono text-xs tabular-nums"
                  title="HTTP Status"
                />
                <Input
                  type="number"
                  value={r.delay_ms}
                  onChange={(e) =>
                    setRoutes((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, delay_ms: Number(e.target.value) } : x))
                    )
                  }
                  className="h-7 font-mono text-xs tabular-nums"
                  title="Simulated Delay (ms)"
                />
                <button
                  type="button"
                  onClick={() => setRoutes((prev) => prev.filter((_, i) => i !== idx))}
                  className="flex h-7 w-7 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <CodeEditor
                value={r.body}
                onChange={(body) =>
                  setRoutes((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, body } : x))
                  )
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
          <div className="border-b border-border-subtle bg-surface-2 px-3.5 py-2 text-xs font-semibold text-fg-secondary">
            Live Incoming Traffic ({hits.length})
          </div>
          <div className="flex-1 overflow-auto divide-y divide-border-subtle">
            {hits.length === 0 ? (
              <p className="p-6 text-center text-xs text-fg-muted">
                Start the Mock Server and send requests to inspect live traffic here.
              </p>
            ) : (
              hits.map((h) => (
                <div key={h.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <MethodBadge method={h.method} />
                    <span className="font-mono text-fg-primary truncate">{h.path}</span>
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
