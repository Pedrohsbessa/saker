import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { sakerIpc } from "../lib/ipc";
import type { Workspace } from "../lib/types";

function CrashWidget(): null {
  throw new Error("Simulated unexpected render failure");
}

describe("App startup & malformed IPC resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("renders cleanly when Tauri workspace_open_default returns omitted empty arrays", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};

    // Exact JSON shape previously returned by Rust serde when skip_serializing_if = Vec::is_empty
    const sparseWorkspace = {
      root_path: "/Users/test/Library/Application Support/dev.saker.studio/default-workspace",
      manifest: {
        version: 1,
        name: "My Saker Workspace",
        description: "Local-first Saker API workspace",
        active_environment: "local",
      },
      collections: [
        {
          version: 1,
          id: "getting-started",
          name: "getting-started",
          auth: { type: "none" },
          scripts: {},
          slug: "getting-started",
          requests: [
            {
              version: 1,
              id: "req-1",
              name: "Sample GET Request",
              protocol: "http",
              sort_order: 0,
              http: {
                method: "GET",
                url: "https://httpbin.org/get",
                auth: { type: "none" },
                body: { type: "none" },
                settings: {
                  timeout_ms: 30000,
                  follow_redirects: true,
                  max_redirects: 10,
                  verify_tls: true,
                  store_cookies: true,
                },
              },
              scripts: {},
            },
          ],
        },
      ],
      environments: [
        {
          version: 1,
          name: "local",
          color: "#10B981",
        },
      ],
    } as unknown as Workspace;

    vi.spyOn(sakerIpc, "workspaceOpenDefault").mockResolvedValue(sparseWorkspace);
    vi.spyOn(sakerIpc, "vaultStatus").mockResolvedValue({
      exists: false,
      unlocked: false,
      keys: [],
    });
    vi.spyOn(sakerIpc, "historyList").mockResolvedValue([]);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("My Saker Workspace")).toBeTruthy();
    });
    expect(screen.getByText("SAKER")).toBeTruthy();
    expect(screen.getAllByText("Sample GET Request").length).toBeGreaterThan(0);
  });

  it("displays ErrorBoundary recovery UI instead of a blank black screen on render error", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <CrashWidget />
      </ErrorBoundary>
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Saker Studio encountered a rendering error/i)).toBeTruthy();
    expect(screen.getAllByText(/Simulated unexpected render failure/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Reload Saker Studio/i })).toBeTruthy();

    consoleSpy.mockRestore();
  });
});
