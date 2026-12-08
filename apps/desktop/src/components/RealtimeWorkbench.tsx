import { Plug, Radio, Send, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../lib/cn";
import { kestrelIpc } from "../lib/ipc";
import type { SseEvent, WsEvent } from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { Button, Input, MethodBadge, Tabs } from "./ui/primitives";

export function RealtimeWorkbench() {
  const [wsUrl, setWsUrl] = useState("wss://echo.websocket.events");
  const [wsSessionId, setWsSessionId] = useState<string | null>(null);
  const [wsDraft, setWsDraft] = useState('{"type":"ping","client":"kestrel"}');
  const [wsEvents, setWsEvents] = useState<WsEvent[]>([]);
  const [wsError, setWsError] = useState<string | null>(null);

  const [sseUrl, setSseUrl] = useState("http://127.0.0.1:4010/events");
  const [sseSessionId, setSseSessionId] = useState<string | null>(null);
  const [sseEvents, setSseEvents] = useState<SseEvent[]>([]);
  const [sseError, setSseError] = useState<string | null>(null);

  useEffect(() => {
    let unlistenWs: (() => void) | undefined;
    let unlistenSse: (() => void) | undefined;

    void kestrelIpc.onWsEvent((ev) => {
      setWsEvents((prev) => [ev, ...prev].slice(0, 200));
    }).then((fn) => {
      unlistenWs = fn;
    });

    void kestrelIpc.onSseEvent((ev) => {
      setSseEvents((prev) => [ev, ...prev].slice(0, 200));
    }).then((fn) => {
      unlistenSse = fn;
    });

    return () => {
      unlistenWs?.();
      unlistenSse?.();
    };
  }, []);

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
      setWsError(String(e));
    }
  };

  const disconnectWs = async () => {
    if (!wsSessionId) return;
    await kestrelIpc.wsDisconnect(wsSessionId);
    setWsSessionId(null);
  };

  const sendWs = async () => {
    if (!wsSessionId || !wsDraft.trim()) return;
    try {
      await kestrelIpc.wsSend(wsSessionId, wsDraft);
    } catch (e) {
      setWsError(String(e));
    }
  };

  const connectSse = async () => {
    setSseError(null);
    try {
      const sid = await kestrelIpc.sseConnect({ url: sseUrl, headers: [] });
      setSseSessionId(sid);
    } catch (e) {
      setSseError(String(e));
    }
  };

  const disconnectSse = async () => {
    if (!sseSessionId) return;
    await kestrelIpc.sseDisconnect(sseSessionId);
    setSseSessionId(null);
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
            className="font-mono"
          />
          {wsSessionId ? (
            <Button variant="danger" size="md" onClick={() => void disconnectWs()}>
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </Button>
          ) : (
            <Button variant="primary" size="md" onClick={() => void connectWs()}>
              <Plug className="h-3.5 w-3.5" />
              Connect
            </Button>
          )}
        </div>

        {wsError && (
          <div className="rounded-[8px] border border-danger/35 bg-danger/10 p-2.5 text-xs text-danger font-mono">
            {wsError}
          </div>
        )}

        <div className="flex gap-2 items-end">
          <CodeEditor
            value={wsDraft}
            onChange={setWsDraft}
            language="json"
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
            <Send className="h-3.5 w-3.5" />
            Send Frame
          </Button>
        </div>

        <div className="rounded-[10px] border border-border-subtle bg-surface-1 divide-y divide-border-subtle overflow-hidden">
          <div className="px-3 py-2 text-[11px] font-medium text-fg-muted bg-surface-2">
            Live Frame Stream ({wsEvents.length})
          </div>
          {wsEvents.length === 0 ? (
            <p className="p-4 text-xs text-fg-muted">
              Connect to a WebSocket server to inspect incoming and outgoing frames in real time.
            </p>
          ) : (
            wsEvents.map((ev, i) => (
              <div key={i} className="flex items-start gap-3 px-3 py-2 font-mono text-xs">
                <span
                  className={cn(
                    "uppercase text-[10px] font-semibold w-16 shrink-0",
                    ev.direction === "incoming"
                      ? "text-emerald-400"
                      : ev.direction === "outgoing"
                      ? "text-amber-400"
                      : "text-sky-400"
                  )}
                >
                  {ev.direction}
                </span>
                <span className="text-fg-primary break-all flex-1">{ev.payload}</span>
                <span className="text-fg-muted text-[10px] tabular-nums shrink-0">
                  {new Date(ev.timestamp).toLocaleTimeString()}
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
            className="font-mono"
          />
          {sseSessionId ? (
            <Button variant="danger" size="md" onClick={() => void disconnectSse()}>
              <Unplug className="h-3.5 w-3.5" />
              Stop Stream
            </Button>
          ) : (
            <Button variant="primary" size="md" onClick={() => void connectSse()}>
              <Radio className="h-3.5 w-3.5" />
              Subscribe
            </Button>
          )}
        </div>

        {sseError && (
          <div className="rounded-[8px] border border-danger/35 bg-danger/10 p-2.5 text-xs text-danger font-mono">
            {sseError}
          </div>
        )}

        <div className="rounded-[10px] border border-border-subtle bg-surface-1 divide-y divide-border-subtle overflow-hidden">
          <div className="px-3 py-2 text-[11px] font-medium text-fg-muted bg-surface-2">
            SSE Event Feed ({sseEvents.length})
          </div>
          {sseEvents.length === 0 ? (
            <p className="p-4 text-xs text-fg-muted">No SSE events received yet.</p>
          ) : (
            sseEvents.map((ev, i) => (
              <div key={i} className="px-3 py-2 font-mono text-xs space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-teal-400">event: {ev.event}</span>
                  <span className="text-fg-muted tabular-nums">
                    {ev.id ? `id: ${ev.id} · ` : ""}
                    {new Date(ev.timestamp).toLocaleTimeString()}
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
