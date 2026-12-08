import { Cpu, FileCode2, FolderOpen, Play, Plug, Radar, Send, Square, Unplug } from "lucide-react";
import { useCallback, useState } from "react";
import { useTauriEvent } from "../hooks/useTauriEvent";
import { cn } from "../lib/cn";
import { formatIpcError, formatTimeSafe } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type { GrpcResponseData, GrpcServiceInfo, GrpcStreamEvent } from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { Button, Input, MethodBadge } from "./ui/primitives";

type SchemaSource = "reflection" | "proto";

export function GrpcStudio() {
  const [schemaSource, setSchemaSource] = useState<SchemaSource>("reflection");
  const [protoFile, setProtoFile] = useState("");
  const [endpoint, setEndpoint] = useState("http://127.0.0.1:50051");
  const [services, setServices] = useState<GrpcServiceInfo[]>([]);
  const [selectedService, setSelectedService] = useState("");
  const [selectedMethod, setSelectedMethod] = useState("");
  const [payloadJson, setPayloadJson] = useState("{}");
  const [response, setResponse] = useState<GrpcResponseData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [streamSessionId, setStreamSessionId] = useState<string | null>(null);
  const [streamEvents, setStreamEvents] = useState<GrpcStreamEvent[]>([]);

  const onGrpcEvent = useCallback((ev: GrpcStreamEvent) => {
    setStreamEvents((prev) => [ev, ...prev].slice(0, 200));
    if (ev.kind === "closed") {
      setStreamSessionId((cur) => (cur === ev.session_id ? null : cur));
    }
  }, []);
  useTauriEvent(kestrelIpc.onGrpcEvent, onGrpcEvent);

  const populateServices = (svcs: GrpcServiceInfo[]) => {
    setServices(svcs);
    if (svcs.length > 0) {
      setSelectedService(svcs[0].full_name);
      if (svcs[0].methods?.length > 0) {
        setSelectedMethod(svcs[0].methods[0].name);
        setPayloadJson(svcs[0].methods[0].sample_payload_json);
      }
    }
  };

  const loadSchema = async () => {
    setError(null);
    setLoading(true);
    try {
      const svcs =
        schemaSource === "reflection"
          ? await kestrelIpc.grpcReflect(endpoint, [])
          : await kestrelIpc.grpcInspectProto(protoFile, []);
      populateServices(svcs);
    } catch (e) {
      setError(formatIpcError(e));
    } finally {
      setLoading(false);
    }
  };

  const browseProtoFile = async () => {
    setError(null);
    try {
      const chosen = await kestrelIpc.pickFile("Select Protobuf (.proto) File", [
        { name: "Protobuf Schema", extensions: ["proto"] },
      ]);
      if (!chosen) return;
      setProtoFile(chosen);
      setLoading(true);
      const svcs = await kestrelIpc.grpcInspectProto(chosen, []);
      populateServices(svcs);
    } catch (e) {
      setError(formatIpcError(e));
    } finally {
      setLoading(false);
    }
  };

  const activeServiceObj = services.find((s) => s.full_name === selectedService);
  const activeMethodObj = activeServiceObj?.methods.find((m) => m.name === selectedMethod);
  const isStreamingMethod = Boolean(
    activeMethodObj?.client_streaming || activeMethodObj?.server_streaming
  );

  const methodModeBadge = !activeMethodObj
    ? null
    : activeMethodObj.client_streaming && activeMethodObj.server_streaming
    ? "BIDI STREAM"
    : activeMethodObj.server_streaming
    ? "SERVER STREAM"
    : activeMethodObj.client_streaming
    ? "CLIENT STREAM"
    : "UNARY";

  const invokeRpc = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await kestrelIpc.grpcInvoke({
        endpoint,
        service: selectedService,
        method: selectedMethod,
        proto_file: schemaSource === "proto" ? protoFile || null : null,
        import_paths: [],
        payload_json: payloadJson,
        metadata: [],
        timeout_ms: 15000,
      });
      setResponse(resp);
    } catch (e) {
      setError(formatIpcError(e));
    } finally {
      setLoading(false);
    }
  };

  const openInteractiveStream = async () => {
    setError(null);
    setStreamEvents([]);
    try {
      const sid = await kestrelIpc.grpcStreamStart({
        endpoint,
        service: selectedService,
        method: selectedMethod,
        proto_file: schemaSource === "proto" ? protoFile || null : null,
        import_paths: [],
        payload_json: payloadJson,
        metadata: [],
        timeout_ms: 30000,
      });
      setStreamSessionId(sid);
    } catch (e) {
      setError(formatIpcError(e));
    }
  };

  const sendStreamFrame = async () => {
    if (!streamSessionId) return;
    setError(null);
    try {
      await kestrelIpc.grpcStreamSend(streamSessionId, payloadJson);
    } catch (e) {
      setError(formatIpcError(e));
    }
  };

  const finishStream = async () => {
    if (!streamSessionId) return;
    setError(null);
    try {
      await kestrelIpc.grpcStreamFinish(streamSessionId);
    } catch (e) {
      setError(formatIpcError(e));
    }
  };

  const cancelStream = async () => {
    if (!streamSessionId) return;
    setError(null);
    try {
      await kestrelIpc.grpcStreamCancel(streamSessionId);
    } catch (e) {
      setError(formatIpcError(e));
    } finally {
      setStreamSessionId(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-auto p-4 space-y-4 bg-canvas">
      <div className="rounded-[10px] border border-border-subtle bg-surface-1 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MethodBadge method="GRPC" />
            <h2 className="font-display text-sm font-semibold text-fg-primary">
              Dynamic gRPC Studio
            </h2>
            {methodModeBadge && (
              <span className="rounded-[4px] border border-accent/35 bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
                {methodModeBadge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant={schemaSource === "reflection" ? "primary" : "secondary"}
              onClick={() => setSchemaSource("reflection")}
            >
              <Radar className="h-3 w-3" aria-hidden="true" />
              Server Reflection (v1/v1alpha)
            </Button>
            <Button
              size="xs"
              variant={schemaSource === "proto" ? "primary" : "secondary"}
              onClick={() => setSchemaSource("proto")}
            >
              <FileCode2 className="h-3 w-3" aria-hidden="true" />
              Local .proto (zero protoc)
            </Button>
          </div>
        </div>

        {/* Single endpoint bar + optional .proto picker (no duplicate endpoint inputs) */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2">
          {schemaSource === "reflection" ? (
            <Input
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="http://127.0.0.1:50051"
              className="font-mono"
              aria-label="gRPC server endpoint"
            />
          ) : (
            <div className="flex gap-2">
              <Input
                value={protoFile}
                onChange={(e) => setProtoFile(e.target.value)}
                placeholder="/path/to/service.proto"
                className="font-mono flex-1"
                aria-label="Local .proto file path"
              />
              <Button variant="secondary" size="md" onClick={() => void browseProtoFile()}>
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Browse...
              </Button>
            </div>
          )}
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => void loadSchema()}
          >
            {schemaSource === "reflection" ? (
              <>
                <Radar className="h-3.5 w-3.5" aria-hidden="true" />
                Discover via Reflection
              </>
            ) : (
              <>
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                Compile .proto
              </>
            )}
          </Button>
        </div>

        <div
          className={cn(
            "grid grid-cols-1 gap-2",
            schemaSource === "proto" ? "md:grid-cols-3" : "md:grid-cols-2"
          )}
        >
          {schemaSource === "proto" && (
            <Input
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="http://127.0.0.1:50051"
              className="font-mono"
              aria-label="Target gRPC host"
            />
          )}
          <select
            value={selectedService}
            onChange={(e) => {
              const svcName = e.target.value;
              setSelectedService(svcName);
              const found = services.find((s) => s.full_name === svcName);
              if (found && found.methods[0]) {
                setSelectedMethod(found.methods[0].name);
                setPayloadJson(found.methods[0].sample_payload_json);
              }
            }}
            aria-label="gRPC service"
            className="h-8 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 font-mono text-xs text-fg-primary"
          >
            <option value="">Select Service</option>
            {services.map((s) => (
              <option key={s.full_name} value={s.full_name}>
                {s.full_name}
              </option>
            ))}
          </select>
          <div className="flex gap-1.5">
            <select
              value={selectedMethod}
              onChange={(e) => {
                setSelectedMethod(e.target.value);
                const m = activeServiceObj?.methods.find((x) => x.name === e.target.value);
                if (m) setPayloadJson(m.sample_payload_json);
              }}
              aria-label="gRPC method"
              className="h-8 flex-1 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 font-mono text-xs text-fg-primary"
            >
              <option value="">Select Method</option>
              {activeServiceObj?.methods.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
            <Button
              variant="primary"
              size="md"
              disabled={!selectedService || !selectedMethod || loading}
              onClick={() => void invokeRpc()}
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              Invoke
            </Button>
          </div>
        </div>

        {isStreamingMethod && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border-subtle">
            <span className="text-[11px] text-fg-muted">Interactive Stream:</span>
            {!streamSessionId ? (
              <Button
                size="xs"
                variant="secondary"
                disabled={!selectedService || !selectedMethod}
                onClick={() => void openInteractiveStream()}
              >
                <Plug className="h-3 w-3" aria-hidden="true" />
                Open Live Stream
              </Button>
            ) : (
              <>
                <Button size="xs" variant="primary" onClick={() => void sendStreamFrame()}>
                  <Send className="h-3 w-3" aria-hidden="true" />
                  Send Frame
                </Button>
                <Button size="xs" variant="secondary" onClick={() => void finishStream()}>
                  <Square className="h-3 w-3" aria-hidden="true" />
                  Half-Close Send
                </Button>
                <Button size="xs" variant="danger" onClick={() => void cancelStream()}>
                  <Unplug className="h-3 w-3" aria-hidden="true" />
                  Cancel
                </Button>
              </>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[6px] border border-danger/35 bg-danger/10 p-2.5 font-mono text-xs text-danger"
          >
            {error}
          </div>
        )}
      </div>

      <div className="grid flex-1 min-h-[280px] grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="flex flex-col space-y-1.5">
          <div className="text-xs font-medium text-fg-secondary px-1">
            Request Message (JSON → Protobuf · accepts JSON array for batch streaming)
          </div>
          <CodeEditor
            value={payloadJson}
            onChange={setPayloadJson}
            language="json"
            minHeight="280px"
            maxHeight="480px"
            ariaLabel="gRPC JSON payload editor"
            onSubmit={() => (streamSessionId ? void sendStreamFrame() : void invokeRpc())}
          />
        </div>

        <div className="flex flex-col rounded-[10px] border border-border-subtle bg-surface-1 overflow-hidden">
          <div className="flex items-center justify-between border-b border-border-subtle bg-surface-2 px-3 py-2 text-xs font-medium text-fg-secondary">
            <span className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              {streamEvents.length > 0
                ? `Live Stream (${streamEvents.length} events)`
                : "gRPC Response"}
            </span>
            {response && streamEvents.length === 0 && (
              <span className="font-mono text-[11px] tabular-nums text-fg-primary">
                {response.status_name} ({response.status_code}) · {(response.messages ?? []).length}{" "}
                msg · {response.duration_ms}ms
              </span>
            )}
          </div>

          {streamEvents.length > 0 ? (
            <div className="flex-1 overflow-auto divide-y divide-border-subtle">
              {streamEvents.map((ev) => (
                <div
                  key={`${ev.session_id}-${ev.sequence}-${ev.kind}`}
                  className="px-3 py-2 font-mono text-xs space-y-1"
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span
                      className={cn(
                        "uppercase font-semibold",
                        ev.direction === "incoming"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : ev.direction === "outgoing"
                          ? "text-amber-800 dark:text-amber-400"
                          : "text-sky-700 dark:text-sky-400"
                      )}
                    >
                      {ev.direction} · #{ev.sequence} ({ev.kind})
                    </span>
                    <span className="text-fg-muted tabular-nums">
                      {formatTimeSafe(ev.timestamp)}
                    </span>
                  </div>
                  <pre className="text-fg-primary whitespace-pre-wrap break-all">
                    {ev.payload_json}
                  </pre>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-2 flex-1 min-h-0">
              <CodeEditor
                value={
                  response
                    ? response.status_message
                      ? `// ${response.status_message}\n${response.payload_json}`
                      : response.payload_json
                    : "// Discover via Server Reflection or compile a .proto file, then invoke any Unary or Streaming RPC."
                }
                language="json"
                readOnly
                showJsonStatus={false}
                minHeight="250px"
                maxHeight="460px"
                ariaLabel="gRPC response viewer"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
