import { describe, expect, it } from "vitest";
import { clampInt, formatIpcError, formatTimeSafe } from "../formatError";

describe("formatError & numeric sanitizers", () => {
  it("formats Rust ErrorPayload objects cleanly without [object Object]", () => {
    expect(
      formatIpcError({ code: "NOT_FOUND", message: "collection 'proj9' not found" })
    ).toBe("[NOT_FOUND] collection 'proj9' not found");
    expect(formatIpcError({ message: "Vault is locked" })).toBe("Vault is locked");
    expect(formatIpcError(new Error("Connection refused"))).toBe("Connection refused");
    expect(formatIpcError("raw string error")).toBe("raw string error");
    expect(formatIpcError({})).not.toContain("[object Object]");
  });

  it("clamps invalid or NaN numeric inputs safely for Rust IPC", () => {
    expect(clampInt("", 1, 100, 1)).toBe(1);
    expect(clampInt("abc", 1, 100, 5)).toBe(5);
    expect(clampInt(Number.NaN, 1024, 65535, 8888)).toBe(8888);
    expect(clampInt(-50, 0, 100, 0)).toBe(0);
    expect(clampInt(999999, 1024, 65535, 4010)).toBe(65535);
    expect(clampInt(42.9, 1, 100, 1)).toBe(42);
  });

  it("handles invalid timestamps without rendering Invalid Date", () => {
    expect(formatTimeSafe("not-a-date")).toBe("--:--:--");
    expect(formatTimeSafe("2026-12-08T15:00:00Z")).not.toBe("Invalid Date");
  });
});
