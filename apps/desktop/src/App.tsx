import {
  Command,
  Cpu,
  FolderGit2,
  Gauge,
  Globe,
  History,
  Lock,
  Moon,
  Plus,
  Radio,
  Server,
  Shield,
  Sun,
  Unlock,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { GrpcStudio } from "./components/GrpcStudio";
import { MockServerPanel } from "./components/MockServerPanel";
import { ProxyInterceptorPanel } from "./components/ProxyInterceptorPanel";
import { RealtimeWorkbench } from "./components/RealtimeWorkbench";
import { RequestStudio } from "./components/RequestStudio";
import { RunnerAndLoadPanel } from "./components/RunnerAndLoadPanel";
import { TabBar } from "./components/TabBar";
import { ImportModal, VaultModal } from "./components/VaultAndImportModals";
import { Button, MethodBadge } from "./components/ui/primitives";
import { cn } from "./lib/cn";
import {
  createStarterWorkspace,
  isTauriRuntime,
  kestrelIpc,
  normalizeWorkspace,
} from "./lib/ipc";
import {
  createBlankRequest,
  createInitialTabsState,
  tabsReducer,
} from "./lib/tabsReducer";
import type {
  ExecutionOutcome,
  HistoryEntry,
  SavedRequest,
  VaultStatusDto,
  Workspace,
} from "./lib/types";
import { collectVariableCatalog } from "./lib/variableSuggestions";

type WorkbenchMode = "http" | "realtime" | "grpc" | "runner" | "mock" | "proxy";

export function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [mode, setMode] = useState<WorkbenchMode>("http");
  const [workspace, setWorkspace] = useState<Workspace>(() => createStarterWorkspace());

  const [tabsState, dispatchTabs] = useReducer(tabsReducer, undefined, () => {
    const starter = createStarterWorkspace();
    const firstCol = starter.collections[0];
    const firstReq = firstCol?.requests[0] ?? createBlankRequest();
    return createInitialTabsState(firstCol?.slug ?? "demo-store", firstReq);
  });

  const [vaultStatus, setVaultStatus] = useState<VaultStatusDto>({
    exists: false,
    unlocked: false,
    keys: [],
  });
  const [vaultOpen, setVaultOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"collections" | "history">("collections");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const activeTab = useMemo(
    () => tabsState.tabs.find((t) => t.tabId === tabsState.activeTabId) ?? tabsState.tabs[0],
    [tabsState]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (isTauriRuntime()) {
      void kestrelIpc
        .workspaceOpenDefault()
        .then(async (rawWs) => {
          const ws = normalizeWorkspace(rawWs);
          setWorkspace(ws);
          const firstCol = ws.collections[0];
          if (firstCol?.requests[0]) {
            dispatchTabs({
              type: "RESET_TO_REQUEST",
              collectionSlug: firstCol.slug,
              request: firstCol.requests[0],
            });
          }
          setVaultStatus(await kestrelIpc.vaultStatus());
          setHistory(await kestrelIpc.historyList(40));
        })
        .catch(() => {});
    } else {
      void kestrelIpc.vaultStatus().then(setVaultStatus).catch(() => {});
      void kestrelIpc.historyList(40).then(setHistory).catch(() => {});
    }
  }, []);

  const handleSaveRequest = useCallback(async () => {
    if (!activeTab) return;
    if (!isTauriRuntime()) {
      dispatchTabs({ type: "MARK_SAVED", tabId: activeTab.tabId });
      showToast("Saved in browser preview state");
      return;
    }
    try {
      const ws = await kestrelIpc.saveRequest(activeTab.collectionSlug, activeTab.request);
      setWorkspace(ws);
      dispatchTabs({ type: "MARK_SAVED", tabId: activeTab.tabId });
      showToast(`Saved ${activeTab.request.name}.toml`);
    } catch (e) {
      showToast(`Save failed: ${String(e)}`);
    }
  }, [activeTab, showToast]);

  // Global keyboard shortcuts: ⌘K Palette, ⌘T New Tab, ⌘W Close Tab, ⌘S Save, Esc Modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setMode("http");
        dispatchTabs({
          type: "NEW_TAB",
          collectionSlug: activeTab?.collectionSlug ?? workspace.collections[0]?.slug ?? "demo-store",
        });
      } else if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        if (activeTab) {
          dispatchTabs({ type: "CLOSE_TAB", tabId: activeTab.tabId });
        }
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveRequest();
      } else if (e.key === "Escape") {
        setVaultOpen(false);
        setImportOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, handleSaveRequest, workspace.collections]);

  const openWorkspaceFromFinder = useCallback(async () => {
    try {
      const selectedPath = await kestrelIpc.pickDirectory("Open Kestrel Workspace Folder");
      if (!selectedPath) {
        if (!isTauriRuntime()) {
          showToast("Native folder picker is available in the Kestrel Desktop app");
        }
        return;
      }
      const ws = normalizeWorkspace(await kestrelIpc.workspaceOpen(selectedPath));
      setWorkspace(ws);
      const firstCol = ws.collections[0];
      if (firstCol?.requests[0]) {
        dispatchTabs({
          type: "RESET_TO_REQUEST",
          collectionSlug: firstCol.slug,
          request: firstCol.requests[0],
        });
      }
      setVaultStatus(await kestrelIpc.vaultStatus());
      setHistory(await kestrelIpc.historyList(40));
      showToast(`Opened workspace '${ws.manifest.name}'`);
    } catch (e) {
      const msg =
        typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : String(e);
      showToast(`Failed opening workspace: ${msg}`);
    }
  }, [showToast]);

  const handleOpenRequestInTab = useCallback((collectionSlug: string, request: SavedRequest) => {
    dispatchTabs({ type: "OPEN_REQUEST", collectionSlug, request });
    setMode("http");
  }, []);

  const handleCreateTab = useCallback(() => {
    const colSlug = activeTab?.collectionSlug ?? workspace.collections[0]?.slug ?? "demo-store";
    dispatchTabs({ type: "NEW_TAB", collectionSlug: colSlug });
    setMode("http");
  }, [activeTab?.collectionSlug, workspace.collections]);

  const handleExecuted = useCallback((tabId: string, outcome: ExecutionOutcome) => {
    dispatchTabs({ type: "RECORD_OUTCOME", tabId, outcome });
    void kestrelIpc.historyList(40).then(setHistory).catch(() => {});
  }, []);

  const activeCollection = useMemo(
    () => workspace.collections.find((c) => c.slug === activeTab?.collectionSlug),
    [workspace.collections, activeTab?.collectionSlug]
  );

  const variableCatalog = useMemo(
    () => collectVariableCatalog(workspace, activeCollection, vaultStatus.keys),
    [workspace, activeCollection, vaultStatus.keys]
  );

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];

    for (const col of workspace.collections) {
      for (const req of col.requests ?? []) {
        items.push({
          id: `req-${col.slug}-${req.id}`,
          label: req.name,
          category: "Request",
          hint: `${req.http?.method ?? req.protocol.toUpperCase()} · ${col.name}`,
          keywords: `${req.http?.url ?? ""} ${col.slug} ${(req.tags ?? []).join(" ")}`,
          onSelect: () => handleOpenRequestInTab(col.slug, req),
        });
      }
    }

    for (const env of workspace.environments) {
      items.push({
        id: `env-${env.name}`,
        label: `Switch Environment: ${env.name}`,
        category: "Env",
        hint: `${(env.variables ?? []).length} vars`,
        keywords: `environment ${env.name}`,
        onSelect: () => {
          setWorkspace((prev) => ({
            ...prev,
            manifest: { ...prev.manifest, active_environment: env.name },
          }));
          if (isTauriRuntime()) void kestrelIpc.setActiveEnv(env.name);
          showToast(`Switched environment to '${env.name}'`);
        },
      });
    }

    items.push(
      {
        id: "mode-http",
        label: "Open HTTP / GraphQL Studio",
        category: "Workbench",
        keywords: "http rest graphql request",
        onSelect: () => setMode("http"),
      },
      {
        id: "mode-realtime",
        label: "Open WebSocket & SSE Workbench",
        category: "Workbench",
        keywords: "websocket ws sse stream realtime",
        onSelect: () => setMode("realtime"),
      },
      {
        id: "mode-grpc",
        label: "Open Dynamic gRPC Studio (Reflection + Streaming)",
        category: "Workbench",
        keywords: "grpc proto reflection streaming",
        onSelect: () => setMode("grpc"),
      },
      {
        id: "mode-runner",
        label: "Open Collection Runner & Load Tester",
        category: "Workbench",
        keywords: "runner load test benchmark hdr",
        onSelect: () => setMode("runner"),
      },
      {
        id: "mode-mock",
        label: "Open Local Mock Server",
        category: "Workbench",
        keywords: "mock server axum routes",
        onSelect: () => setMode("mock"),
      },
      {
        id: "mode-proxy",
        label: "Open HTTP Proxy Interceptor",
        category: "Workbench",
        keywords: "proxy intercept capture charles traffic",
        onSelect: () => setMode("proxy"),
      },
      {
        id: "act-new-tab",
        label: "New Request Tab",
        category: "Action",
        shortcut: "⌘T",
        onSelect: handleCreateTab,
      },
      {
        id: "act-close-tab",
        label: "Close Current Request Tab",
        category: "Action",
        shortcut: "⌘W",
        onSelect: () => {
          if (activeTab) dispatchTabs({ type: "CLOSE_TAB", tabId: activeTab.tabId });
        },
      },
      {
        id: "act-save",
        label: "Save Current Request (.toml)",
        category: "Action",
        shortcut: "⌘S",
        onSelect: () => void handleSaveRequest(),
      },
      {
        id: "act-open-workspace",
        label: "Open Workspace Folder (Finder / Explorer)",
        category: "Action",
        keywords: "open folder workspace finder directory git",
        onSelect: () => void openWorkspaceFromFinder(),
      },
      {
        id: "act-vault",
        label: "Open Local Encrypted Secrets Vault",
        category: "Security",
        keywords: "vault secret password aes",
        onSelect: () => setVaultOpen(true),
      },
      {
        id: "act-import",
        label: "Import Postman / OpenAPI / cURL",
        category: "Action",
        keywords: "import postman openapi curl swagger",
        onSelect: () => setImportOpen(true),
      },
      {
        id: "act-theme",
        label: "Toggle Dark / Light Theme",
        category: "Action",
        keywords: "theme dark light appearance",
        onSelect: () => setDarkMode((d) => !d),
      }
    );

    return items;
  }, [
    workspace.collections,
    workspace.environments,
    handleOpenRequestInTab,
    handleCreateTab,
    handleSaveRequest,
    openWorkspaceFromFinder,
    activeTab,
    showToast,
  ]);

  const previousBodyForDiff =
    activeTab && activeTab.previousBodies.length >= 2
      ? activeTab.previousBodies[activeTab.previousBodies.length - 2]
      : null;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-fg-primary">
      {/* Top Studio Header */}
      <header className="flex h-11 items-center justify-between gap-3 border-b border-border-subtle bg-surface-1 px-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-6 w-6 items-center justify-center rounded-[5px] bg-accent text-accent-fg font-display text-xs font-bold">
            K
          </div>
          <span className="font-display text-sm font-bold tracking-tight">KESTREL</span>
          <span className="hidden sm:inline rounded-[4px] border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
            LOCAL-FIRST · RUST
          </span>
          {!isTauriRuntime() && (
            <span className="rounded-[4px] border border-warning/35 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] text-warning">
              BROWSER PREVIEW
            </span>
          )}
        </div>

        {/* Workspace Path, Command Palette & Environment Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open Command Palette"
            className="flex h-7 items-center gap-2 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-muted hover:border-border-strong hover:text-fg-primary transition-colors cursor-pointer"
          >
            <Command className="h-3 w-3 text-accent" />
            <span className="hidden sm:inline">Commands</span>
            <kbd className="rounded bg-surface-3 px-1 font-mono text-[10px] text-fg-secondary">
              ⌘K
            </kbd>
          </button>

          <Button
            size="xs"
            variant="secondary"
            onClick={() => void openWorkspaceFromFinder()}
            title={`Active workspace: ${workspace.root_path} — Click to choose another folder`}
          >
            <FolderGit2 className="h-3.5 w-3.5 text-accent" />
            <span className="max-w-[140px] truncate">{workspace.manifest.name}</span>
            <span className="text-fg-muted">· Open</span>
          </Button>

          <select
            value={workspace.manifest.active_environment ?? ""}
            onChange={(e) => {
              const env = e.target.value || null;
              setWorkspace((prev) => ({
                ...prev,
                manifest: { ...prev.manifest, active_environment: env },
              }));
              if (isTauriRuntime()) {
                void kestrelIpc.setActiveEnv(env);
              }
            }}
            aria-label="Active environment"
            className="h-7 rounded-[6px] border border-border-subtle bg-surface-2 px-2 text-xs text-fg-primary"
          >
            <option value="">No Environment</option>
            {workspace.environments.map((env) => (
              <option key={env.name} value={env.name}>
                Env: {env.name}
              </option>
            ))}
          </select>

          <Button
            size="xs"
            variant={vaultStatus.unlocked ? "success" : "secondary"}
            onClick={() => setVaultOpen(true)}
            title="Encrypted local secrets (.kestrel.vault)"
          >
            {vaultStatus.unlocked ? (
              <Unlock className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
            Vault
          </Button>

          <Button size="xs" variant="secondary" onClick={() => setImportOpen(true)}>
            <Upload className="h-3.5 w-3.5" />
            Import
          </Button>

          <Button
            size="icon"
            variant="ghost"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle theme"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </header>

      {/* Main Cockpit Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Far-Left Activity Rail */}
        <nav
          aria-label="Workbench modes"
          className="flex w-12 flex-col items-center gap-1.5 border-r border-border-subtle bg-surface-1 py-2.5 shrink-0"
        >
          {(
            [
              ["http", Globe, "HTTP / GraphQL"],
              ["realtime", Radio, "WebSocket & SSE"],
              ["grpc", Cpu, "gRPC (Reflection + Streaming)"],
              ["runner", Gauge, "Runner & Load Test"],
              ["mock", Server, "Local Mock Server"],
              ["proxy", Shield, "HTTP Proxy Interceptor"],
            ] as const
          ).map(([id, Icon, title]) => (
            <button
              key={id}
              type="button"
              title={title}
              aria-label={title}
              aria-current={mode === id ? "page" : undefined}
              onClick={() => setMode(id)}
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-[7px] transition-colors cursor-pointer",
                mode === id
                  ? "bg-accent/18 text-accent border border-accent/35"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg-primary"
              )}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </nav>

        {/* Collections / History Sidebar */}
        <aside className="flex w-64 flex-col border-r border-border-subtle bg-surface-1 shrink-0 min-h-0">
          <div className="flex items-center justify-between border-b border-border-subtle px-2.5 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSidebarTab("collections")}
                className={cn(
                  "rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer",
                  sidebarTab === "collections"
                    ? "bg-surface-3 text-fg-primary"
                    : "text-fg-muted hover:text-fg-secondary"
                )}
              >
                Collections
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab("history")}
                className={cn(
                  "flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer",
                  sidebarTab === "history"
                    ? "bg-surface-3 text-fg-primary"
                    : "text-fg-muted hover:text-fg-secondary"
                )}
              >
                <History className="h-3 w-3" />
                History
              </button>
            </div>
            <Button size="icon" variant="ghost" onClick={handleCreateTab} title="New Request Tab (⌘T)" aria-label="New Request">
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex-1 overflow-auto p-2 space-y-3">
            {sidebarTab === "collections" ? (
              workspace.collections.map((col) => (
                <div key={col.id} className="space-y-1">
                  <div className="flex items-center justify-between px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                    <span className="truncate">{col.name}</span>
                    <span className="font-mono text-[10px] tabular-nums">
                      {col.requests.length}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {col.requests.map((req) => {
                      const selected = req.id === activeTab?.request.id && mode === "http";
                      return (
                        <button
                          key={req.id}
                          type="button"
                          onClick={() => handleOpenRequestInTab(col.slug, req)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                            selected
                              ? "bg-surface-3 text-fg-primary font-medium"
                              : "text-fg-secondary hover:bg-surface-2 hover:text-fg-primary"
                          )}
                        >
                          <MethodBadge
                            method={req.http?.method ?? req.protocol.toUpperCase()}
                            className="w-11 shrink-0 text-center"
                          />
                          <span className="truncate">{req.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : history.length === 0 ? (
              <p className="p-4 text-center text-xs text-fg-muted">No recorded history yet.</p>
            ) : (
              history.map((h) => (
                <div
                  key={h.id}
                  className="rounded-[6px] border border-border-subtle bg-surface-2 p-2 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <MethodBadge method={h.method} />
                    <span className="font-mono text-[10px] text-fg-muted tabular-nums">
                      {h.status} · {h.duration_ms}ms
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-fg-secondary truncate">{h.url}</div>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Active Workbench Stage */}
        <main className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          {mode === "http" && activeTab && (
            <>
              <TabBar
                tabs={tabsState.tabs}
                activeTabId={activeTab.tabId}
                onActivate={(tabId) => dispatchTabs({ type: "ACTIVATE_TAB", tabId })}
                onClose={(tabId) => dispatchTabs({ type: "CLOSE_TAB", tabId })}
                onNewTab={handleCreateTab}
              />
              <RequestStudio
                key={activeTab.tabId}
                request={activeTab.request}
                collectionId={activeCollection?.id ?? null}
                activeEnvName={workspace.manifest.active_environment ?? null}
                variables={variableCatalog}
                initialOutcome={activeTab.lastOutcome}
                onChangeRequest={(next) =>
                  dispatchTabs({ type: "UPDATE_REQUEST", tabId: activeTab.tabId, request: next })
                }
                onSave={handleSaveRequest}
                onExecuted={(outcome) => handleExecuted(activeTab.tabId, outcome)}
                previousBodyForDiff={previousBodyForDiff}
              />
            </>
          )}
          {mode === "realtime" && <RealtimeWorkbench />}
          {mode === "grpc" && <GrpcStudio />}
          {mode === "runner" && <RunnerAndLoadPanel workspace={workspace} />}
          {mode === "mock" && <MockServerPanel />}
          {mode === "proxy" && (
            <ProxyInterceptorPanel
              workspace={workspace}
              onWorkspaceUpdated={setWorkspace}
              onOpenInRequestStudio={(req) =>
                handleOpenRequestInTab(
                  workspace.collections[0]?.slug ?? "captured",
                  req
                )
              }
            />
          )}
        </main>
      </div>

      {/* Modals, Command Palette & Live Toast */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={commandItems}
      />
      <VaultModal
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        vaultStatus={vaultStatus}
        onVaultUpdated={setVaultStatus}
      />
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(ws) => {
          setWorkspace(ws);
          showToast("Imported successfully into workspace");
        }}
      />
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 rounded-[8px] border border-border-strong bg-surface-2 px-3.5 py-2 text-xs font-medium text-fg-primary shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
