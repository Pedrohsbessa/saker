import { CheckCircle2, Flame, Play, XCircle } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { cn } from "../lib/cn";
import { clampInt, formatIpcError } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type {
  CollectionRunSummary,
  HttpMethod,
  LoadTestSummary,
  RequestRunResult,
  Workspace,
} from "../lib/types";
import { Button, Input, Tabs } from "./ui/primitives";

export function RunnerAndLoadPanel({ workspace }: { workspace: Workspace }) {
  const [selectedSlug, setSelectedSlug] = useState(workspace.collections[0]?.slug ?? "");
  const [folderFilter, setFolderFilter] = useState("");
  const [iterations, setIterations] = useState(1);
  const [delayMs, setDelayMs] = useState(0);
  const [bailOnFailure, setBailOnFailure] = useState(false);
  const [runningCol, setRunningCol] = useState(false);
  const [liveSteps, setLiveSteps] = useState<RequestRunResult[]>([]);
  const [summary, setSummary] = useState<CollectionRunSummary | null>(null);
  const [runnerErr, setRunnerErr] = useState<string | null>(null);

  // Load test state
  const [loadUrl, setLoadUrl] = useState("http://127.0.0.1:4010/api/health");
  const [loadMethod, setLoadMethod] = useState<HttpMethod>("GET");
  const [vus, setVus] = useState(10);
  const [durationSecs, setDurationSecs] = useState(5);
  const [runningLoad, setRunningLoad] = useState(false);
  const [loadSummary, setLoadSummary] = useState<LoadTestSummary | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const colId = useId();
  const folderId = useId();
  const iterId = useId();
  const delayId = useId();
  const methodId = useId();
  const urlId = useId();
  const vusId = useId();
  const durId = useId();

  // Always derive a valid slug from the active workspace (prevents stale slug on workspace switch)
  const effectiveSlug = useMemo(() => {
    if (workspace.collections.some((c) => c.slug === selectedSlug)) {
      return selectedSlug;
    }
    return workspace.collections[0]?.slug ?? "";
  }, [workspace.collections, selectedSlug]);

  const onRunnerStep = useCallback((step: RequestRunResult) => {
    setLiveSteps((prev) => [...prev, step]);
  }, []);
  useTauriEvent(kestrelIpc.onRunnerStep, onRunnerStep);

  const runCollection = async () => {
    if (!effectiveSlug) return;
    setRunningCol(true);
    setLiveSteps([]);
    setSummary(null);
    setRunnerErr(null);
    try {
      const res = await kestrelIpc.runnerExecute({
        collection_slug: effectiveSlug,
        environment_name: workspace.manifest.active_environment ?? null,
        options: {
          iterations: clampInt(iterations, 1, 100, 1),
          delay_ms: clampInt(delayMs, 0, 60000, 0),
          bail_on_failure: bailOnFailure,
          data_rows: [],
          folder_filter: folderFilter.trim() || null,
        },
      });
      setSummary(res);
    } catch (e) {
      setRunnerErr(formatIpcError(e));
    } finally {
      setRunningCol(false);
    }
  };

  const executeLoadTest = async () => {
    setRunningLoad(true);
    setLoadErr(null);
    setLoadSummary(null);
    try {
      const res = await kestrelIpc.loadTestRun({
        request: {
          method: loadMethod,
          url: loadUrl,
          query: [],
          headers: [],
          auth: { type: "none" },
          body: { type: "none" },
          settings: {
            timeout_ms: 15000,
            follow_redirects: true,
            max_redirects: 5,
            verify_tls: true,
            store_cookies: false,
          },
        },
        virtual_users: clampInt(vus, 1, 200, 10),
        duration_secs: clampInt(durationSecs, 1, 120, 5),
        ramp_up_secs: 0,
      });
      setLoadSummary(res);
    } catch (e) {
      setLoadErr(formatIpcError(e));
    } finally {
      setRunningLoad(false);
    }
  };

  const stepsToRender = summary?.results ?? liveSteps;

  return (
    <Tabs defaultValue="runner" className="flex-1 min-h-0 bg-canvas">
      <Tabs.List className="bg-surface-1 px-3 py-1">
        <Tabs.Trigger value="runner">Collection Runner</Tabs.Trigger>
        <Tabs.Trigger value="load">Native Rust Load Tester</Tabs.Trigger>
      </Tabs.List>

      <Tabs.Content value="runner" className="p-4 space-y-4">
        <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[180px] flex-1">
            <label htmlFor={colId} className="mb-1 block text-[11px] text-fg-muted">
              Collection
            </label>
            <select
              id={colId}
              value={effectiveSlug}
              onChange={(e) => setSelectedSlug(e.target.value)}
              className="h-8 w-full rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-primary"
            >
              {workspace.collections.length === 0 ? (
                <option value="">No collections available</option>
              ) : (
                workspace.collections.map((c) => (
                  <option key={c.id} value={c.slug}>
                    {c.name} ({c.requests.length} requests)
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="w-40">
            <label htmlFor={folderId} className="mb-1 block text-[11px] text-fg-muted">
              Folder Filter (optional)
            </label>
            <Input
              id={folderId}
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              placeholder="e.g. auth"
              className="font-mono"
            />
          </div>
          <div className="w-20">
            <label htmlFor={iterId} className="mb-1 block text-[11px] text-fg-muted">
              Iterations
            </label>
            <Input
              id={iterId}
              type="number"
              min={1}
              max={100}
              value={iterations}
              onChange={(e) => setIterations(clampInt(e.target.value, 1, 100, 1))}
              className="tabular-nums font-mono"
            />
          </div>
          <div className="w-24">
            <label htmlFor={delayId} className="mb-1 block text-[11px] text-fg-muted">
              Delay (ms)
            </label>
            <Input
              id={delayId}
              type="number"
              min={0}
              max={60000}
              value={delayMs}
              onChange={(e) => setDelayMs(clampInt(e.target.value, 0, 60000, 0))}
              className="tabular-nums font-mono"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs text-fg-secondary h-8 cursor-pointer">
            <input
              type="checkbox"
              checked={bailOnFailure}
              onChange={(e) => setBailOnFailure(e.target.checked)}
              className="accent-amber-500"
            />
            Bail on failure
          </label>
          <Button
            variant="primary"
            size="md"
            disabled={runningCol || !effectiveSlug}
            onClick={() => void runCollection()}
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {runningCol ? "Running..." : "Run Collection"}
          </Button>
        </div>

        {runnerErr && (
          <div
            role="alert"
            className="rounded-[8px] border border-danger/35 bg-danger/10 p-3 font-mono text-xs text-danger"
          >
            {runnerErr}
          </div>
        )}

        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricCard label="Total Requests" value={String(summary.total_requests)} />
            <MetricCard
              label="Passed / Failed"
              value={`${summary.passed_requests} / ${summary.failed_requests}`}
              intent={summary.passed ? "success" : "danger"}
            />
            <MetricCard
              label="Assertions & Tests"
              value={`${summary.passed_assertions}/${summary.total_assertions}`}
            />
            <MetricCard label="Total Duration" value={`${summary.total_duration_ms} ms`} />
          </div>
        )}

        <div className="rounded-[10px] border border-border-subtle bg-surface-1 divide-y divide-border-subtle overflow-hidden">
          {stepsToRender.length === 0 ? (
            <p className="p-6 text-center text-xs text-fg-muted">
              Select a collection (and optional folder) and click <strong>Run Collection</strong> to
              execute all steps with chained variables and assertions.
            </p>
          ) : (
            stepsToRender.map((step, i) => (
              <div
                key={`${step.iteration}-${step.request_id}-${i}`}
                className="flex items-center justify-between px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2">
                  {step.passed ? (
                    <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4 text-danger" aria-hidden="true" />
                  )}
                  <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                    #{step.iteration}
                  </span>
                  <span className="font-medium text-fg-primary">{step.request_name}</span>
                </div>
                <div className="font-mono text-[11px] text-fg-secondary tabular-nums">
                  {step.outcome
                    ? `${step.outcome.response.status} · ${step.outcome.response.timings.total_ms}ms`
                    : step.error ?? "error"}
                </div>
              </div>
            ))
          )}
        </div>
      </Tabs.Content>

      <Tabs.Content value="load" className="p-4 space-y-4">
        <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-fg-primary">
              Native Multi-Threaded Load Generator (HDR Histogram)
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[90px_1fr_90px_90px_auto] gap-2 items-end">
            <div>
              <label htmlFor={methodId} className="mb-1 block text-[11px] text-fg-muted">
                Method
              </label>
              <select
                id={methodId}
                value={loadMethod}
                onChange={(e) => setLoadMethod(e.target.value as HttpMethod)}
                className="h-8 w-full rounded-[6px] border border-border-subtle bg-surface-2 px-2 font-mono text-xs text-fg-primary"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="PATCH">PATCH</option>
                <option value="DELETE">DELETE</option>
                <option value="HEAD">HEAD</option>
              </select>
            </div>
            <div>
              <label htmlFor={urlId} className="mb-1 block text-[11px] text-fg-muted">
                Target URL
              </label>
              <Input
                id={urlId}
                value={loadUrl}
                onChange={(e) => setLoadUrl(e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <label htmlFor={vusId} className="mb-1 block text-[11px] text-fg-muted">
                Virtual Users
              </label>
              <Input
                id={vusId}
                type="number"
                min={1}
                max={200}
                value={vus}
                onChange={(e) => setVus(clampInt(e.target.value, 1, 200, 10))}
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor={durId} className="mb-1 block text-[11px] text-fg-muted">
                Duration (s)
              </label>
              <Input
                id={durId}
                type="number"
                min={1}
                max={120}
                value={durationSecs}
                onChange={(e) => setDurationSecs(clampInt(e.target.value, 1, 120, 5))}
                className="font-mono tabular-nums"
              />
            </div>
            <Button
              variant="primary"
              size="md"
              disabled={runningLoad}
              onClick={() => void executeLoadTest()}
            >
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              {runningLoad ? "Benchmarking..." : "Start Load Test"}
            </Button>
          </div>
          {loadErr && (
            <p role="alert" className="font-mono text-xs text-danger">
              {loadErr}
            </p>
          )}
        </div>

        {loadSummary && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <MetricCard
                label="Throughput"
                value={`${loadSummary.requests_per_sec.toFixed(1)} req/s`}
                intent="accent"
              />
              <MetricCard label="Total Requests" value={String(loadSummary.total_requests)} />
              <MetricCard
                label="Error Rate"
                value={`${loadSummary.error_rate_pct.toFixed(2)}%`}
                intent={loadSummary.error_rate_pct === 0 ? "success" : "danger"}
              />
              <MetricCard
                label="Bandwidth"
                value={`${loadSummary.throughput_mb_per_sec.toFixed(2)} MB/s`}
              />
            </div>

            <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 space-y-3">
              <h3 className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Latency Percentiles (ms)
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {[
                  ["Min", loadSummary.latency.min_ms],
                  ["Mean", loadSummary.latency.mean_ms],
                  ["p50", loadSummary.latency.p50_ms],
                  ["p90", loadSummary.latency.p90_ms],
                  ["p95", loadSummary.latency.p95_ms],
                  ["p99", loadSummary.latency.p99_ms],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-[6px] border border-border-subtle bg-surface-2 p-2.5 text-center"
                  >
                    <div className="text-[11px] text-fg-muted">{label}</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-fg-primary tabular-nums">
                      {Number(val).toFixed(2)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Tabs.Content>
    </Tabs>
  );
}

function MetricCard({
  label,
  value,
  intent,
}: {
  label: string;
  value: string;
  intent?: "success" | "danger" | "accent";
}) {
  return (
    <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-3.5">
      <div className="text-[11px] text-fg-muted">{label}</div>
      <div
        className={cn(
          "mt-1 font-mono text-lg font-bold tabular-nums",
          intent === "success"
            ? "text-success"
            : intent === "danger"
            ? "text-danger"
            : intent === "accent"
            ? "text-accent"
            : "text-fg-primary"
        )}
      >
        {value}
      </div>
    </div>
  );
}
