import { Plug, Radio, Send, Trash2, Unplug } from "lucide-react";
import { useCallback, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { cn } from "../lib/cn";
import { formatIpcError, formatTimeSafe, generateId } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type { SseEvent, WsEvent } from "../lib/types";
import type { VariableSuggestion } from "../lib/variableSuggestions";
import { CodeEditor } from "./CodeEditor";
import { Button, Input, MethodBadge, Tabs } from "./ui/primitives";

type KeyedWsEvent = WsEvent & { _key: string };
type KeyedSseEvent = SseEvent & { _key: string };

export function RealtimeWorkbench({
  variables,
}: {
  variables?: Map<string, VariableSuggestion>;
}) {
  const [wsUrl, setWsUrl] = useState("wss://echo.websocket.events");
  const [wsSessionId, setWsSessionId] = useState<string | null>(null);
  const [wsDraft, setWsDraft] = useState('{"type":"ping","client":"kestrel"}');
  const [wsEvents, setWsEvents] = useState<KeyedWsEvent[]>([]);
  const [wsError, setWsError] = useState<string | null>(null);

  const [sseUrl, setSseUrl] = useState("http://127.0.0.1:4010/events");
  const [sseSessionId, setSseSessionId] = useState<string | null>(null);
  const [sseEvents, setSseEvents] = useState<KeyedSseEvent[]>([]);
  const [sseError, setSseError] = useState<string | null>(null);

  const onWsEvent = useCallback((ev: WsEvent) => {
    setWsEvents((prev) => [{ ...ev, _key: generateId("ws") }, ...prev].slice(0, 200));
  }, []);

  const onSseEvent = useCallback((ev: SseEvent) => {
    setSseEvents((prev) => [{ ...ev, _key: generateId("sse") }, ...prev].slice(0, 200));
  }, []);

  useTauriEvent(kestrelIpc.onWsEvent, onWsEvent);
  useTauriEvent(kestrelIpc.onSseEvent, onSseEvent);

  const connectWs = async () => {
    setWsError(null);
    try {
      const sid = await kestrelIpc.wsConnect({
        url: wsUrl,
        headers: [],
        subprotocols: [],
      });
      setWsSessionId(sid);
    } catch (e) {
      setWsError(formatIpcError(e));
    }
  };

  const disconnectWs = async () => {
    if (!wsSessionId) return;
    setWsError(null);
    try {
      await kestrelIpc.wsDisconnect(wsSessionId);
    } catch (e) {
      setWsError(formatIpcError(e));
    } finally {
      setWsSessionId(null);
    }
  };

  const sendWs = async () => {
    if (!wsSessionId || !wsDraft.trim()) return;
    setWsError(null);
    try {
      await kestrelIpc.wsSend(wsSessionId, wsDraft);
    } catch (e) {
      setWsError(formatIpcError(e));
    }
  };

  const connectSse = async () => {
    setSseError(null);
    try {
      const sid = await kestrelIpc.sseConnect({ url: sseUrl, headers: [] });
      setSseSessionId(sid);
    } catch (e) {
      setSseError(formatIpcError(e));
    }
  };

  const disconnectSse = async () => {
    if (!sseSessionId) return;
    setSseError(null);
    try {
      await kestrelIpc.sseDisconnect(sseSessionId);
    } catch (e) {
      setSseError(formatIpcError(e));
    } finally {
      setSseSessionId(null);
    }
  };

  return (
    <Tabs defaultValue="ws" className="flex-1 min-h-0 bg-canvas">
      <Tabs.List className="bg-surface-1 px-3 py-1">
        <Tabs.Trigger value="ws">WebSocket</Tabs.Trigger>
        <Tabs.Trigger value="sse">Server-Sent Events (SSE)</Tabs.Trigger>
      </Tabs.List>

      <Tabs.Content value="ws" className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <MethodBadge method="WS" />
          <Input
            value={wsUrl}
            onChange={(e) => setWsUrl(e.target.value)}
            placeholder="wss://..."
            aria-label="WebSocket URL"
            className="font-mono"
          />
          {wsSessionId ? (
            <Button variant="danger" size="md" onClick={() => void disconnectWs()}>
              <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
              Disconnect
            </Button>
          ) : (
            <Button variant="primary" size="md" onClick={() => void connectWs()}>
              <Plug className="h-3.5 w-3.5" aria-hidden="true" />
              Connect
            </Button>
          )}
        </div>

        {wsError && (
          <div
            role="alert"
            className="rounded-[8px] border border-danger/35 bg-danger/10 p-2.5 text-xs text-danger font-mono"
          >
            {wsError}
          </div>
        )}

        <div className="flex gap-2 items-end">
          <CodeEditor
            value={wsDraft}
            onChange={setWsDraft}
            language="json"
            variables={variables}
            minHeight="84px"
            maxHeight="180px"
            className="flex-1"
            ariaLabel="WebSocket outbound frame"
            onSubmit={() => void sendWs()}
          />
          <Button
            variant="primary"
            size="md"
            disabled={!wsSessionId}
            onClick={() => void sendWs()}
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Send Frame
          </Button>
        </div>

        <div className="rounded-[10px] border border-border-subtle bg-surface-1 divide-y divide-border-subtle overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 text-[11px] font-medium text-fg-muted bg-surface-2">
            <span>Live Frame Stream ({wsEvents.length})</span>
            {wsEvents.length > 0 && (
              <Button size="xs" variant="ghost" onClick={() => setWsEvents([])}>
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                Clear
              </Button>
            )}
          </div>
          {wsEvents.length === 0 ? (
            <p className="p-4 text-xs text-fg-muted">
              Connect to a WebSocket server to inspect incoming and outgoing frames in real time.
            </p>
          ) : (
            wsEvents.map((ev) => (
              <div key={ev._key} className="flex items-start gap-3 px-3 py-2 font-mono text-xs">
                <span
                  className={cn(
                    "uppercase text-[10px] font-semibold w-16 shrink-0",
                    ev.direction === "incoming"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : ev.direction === "outgoing"
                      ? "text-amber-800 dark:text-amber-400"
                      : "text-sky-700 dark:text-sky-400"
                  )}
                >
                  {ev.direction}
                </span>
                <span className="text-fg-primary break-all flex-1">{ev.payload}</span>
                <span className="text-fg-muted text-[10px] tabular-nums shrink-0">
                  {formatTimeSafe(ev.timestamp)}
                </span>
              </div>
            ))
          )}
        </div>
      </Tabs.Content>

      <Tabs.Content value="sse" className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <MethodBadge method="SSE" />
          <Input
            value={sseUrl}
            onChange={(e) => setSseUrl(e.target.value)}
            placeholder="https://api.example.com/events"
            aria-label="SSE endpoint URL"
            className="font-mono"
          />
          {sseSessionId ? (
            <Button variant="danger" size="md" onClick={() => void disconnectSse()}>
              <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
              Stop Stream
            </Button>
          ) : (
            <Button variant="primary" size="md" onClick={() => void connectSse()}>
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Subscribe
            </Button>
          )}
        </div>

        {sseError && (
          <div
            role="alert"
            className="rounded-[8px] border border-danger/35 bg-danger/10 p-2.5 text-xs text-danger font-mono"
          >
            {sseError}
          </div>
        )}

        <div className="rounded-[10px] border border-border-subtle bg-surface-1 divide-y divide-border-subtle overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 text-[11px] font-medium text-fg-muted bg-surface-2">
            <span>SSE Event Feed ({sseEvents.length})</span>
            {sseEvents.length > 0 && (
              <Button size="xs" variant="ghost" onClick={() => setSseEvents([])}>
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                Clear
              </Button>
            )}
          </div>
          {sseEvents.length === 0 ? (
            <p className="p-4 text-xs text-fg-muted">No SSE events received yet.</p>
          ) : (
            sseEvents.map((ev) => (
              <div key={ev._key} className="px-3 py-2 font-mono text-xs space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-teal-700 dark:text-teal-400">
                    event: {ev.event}
                  </span>
                  <span className="text-fg-muted tabular-nums">
                    {ev.id ? `id: ${ev.id} · ` : ""}
                    {formatTimeSafe(ev.timestamp)}
                  </span>
                </div>
                <pre className="text-fg-primary whitespace-pre-wrap break-all">{ev.data}</pre>
              </div>
            ))
          )}
        </div>
      </Tabs.Content>
    </Tabs>
  );
}
