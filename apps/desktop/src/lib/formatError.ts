/**
 * Extracts a human-readable message from Tauri IPC errors (`ErrorPayload { code, message }`),
 * standard `Error` objects, or raw strings — never returning `"[object Object]"`.
 */
export function formatIpcError(err: unknown): string {
  if (typeof err === "string") {
    return err.trim() || "Unexpected error";
  }
  if (err instanceof Error) {
    return err.message || err.name;
  }
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    const msg = typeof obj.message === "string" ? obj.message.trim() : "";
    const code = typeof obj.code === "string" ? obj.code.trim() : "";
    if (msg && code) return `[${code}] ${msg}`;
    if (msg) return msg;
    if (code) return code;
    try {
      const json = JSON.stringify(err);
      if (json && json !== "{}") return json;
    } catch {
      // ignore circular structures
    }
  }
  return "Unexpected application error";
}

export function generateId(prefix = "id"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatTimeSafe(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toLocaleTimeString();
}

export function clampInt(
  raw: string | number,
  min: number,
  max: number,
  fallback: number
): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}
