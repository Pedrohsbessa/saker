import {
  Command,
  Cpu,
  FolderGit2,
  Gauge,
  Globe,
  Lock,
  Moon,
  Radio,
  Server,
  Shield,
  SlidersHorizontal,
  Sun,
  Unlock,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import kestrelMark from "./assets/kestrel-mark.png";
import { CommandPalette, type CommandItem } from "./components/CommandPalette";
import { EnvironmentModal } from "./components/EnvironmentModal";
import { GrpcStudio } from "./components/GrpcStudio";
import { MockServerPanel } from "./components/MockServerPanel";
import { ProxyInterceptorPanel } from "./components/ProxyInterceptorPanel";
import { RealtimeWorkbench } from "./components/RealtimeWorkbench";
import { RequestStudio } from "./components/RequestStudio";
import { RunnerAndLoadPanel } from "./components/RunnerAndLoadPanel";
import { TabBar } from "./components/TabBar";
import { Dialog } from "./components/ui/Dialog";
import { Button } from "./components/ui/primitives";
import { ImportModal, VaultModal } from "./components/VaultAndImportModals";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar";
import { cn } from "./lib/cn";
import { formatIpcError, generateId } from "./lib/formatError";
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
  Collection,
  ExecutionOutcome,
  HistoryEntry,
  SavedRequest,
  VaultStatusDto,
  Workspace,
} from "./lib/types";
import { collectVariableCatalog } from "./lib/variableSuggestions";

type WorkbenchMode = "http" | "realtime" | "grpc" | "runner" | "mock" | "proxy";

function slugifyName(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "untitled";
}

function resetTabsForWorkspace(
  ws: Workspace,
  dispatchTabs: React.Dispatch<Parameters<typeof tabsReducer>[1]>
) {
  const firstCol = ws.collections.find((c) => c.requests.length > 0) ?? ws.collections[0];
  if (firstCol?.requests[0]) {
    dispatchTabs({
      type: "RESET_TO_REQUEST",
      collectionSlug: firstCol.slug,
      request: firstCol.requests[0],
    });
  } else {
    dispatchTabs({
      type: "RESET_TO_REQUEST",
      collectionSlug: firstCol?.slug ?? "getting-started",
      request: createBlankRequest(),
    });
  }
}

export function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [mode, setMode] = useState<WorkbenchMode>("http");
  const [mountedModes, setMountedModes] = useState<Set<WorkbenchMode>>(() => new Set(["http"]));

  const initialWsRef = useRef<Workspace | null>(null);
  if (!initialWsRef.current) {
    initialWsRef.current = createStarterWorkspace();
  }
  const [workspace, setWorkspace] = useState<Workspace>(() => initialWsRef.current!);

  const [tabsState, dispatchTabs] = useReducer(tabsReducer, undefined, () => {
    const starter = initialWsRef.current!;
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
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const anyModalOpen =
    vaultOpen || envModalOpen || importOpen || paletteOpen || pendingCloseTabId !== null;

  const activeTab = useMemo(
    () => tabsState.tabs.find((t) => t.tabId === tabsState.activeTabId) ?? tabsState.tabs[0],
    [tabsState]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const switchMode = useCallback((next: WorkbenchMode) => {
    setMode(next);
    setMountedModes((prev) => {
      if (prev.has(next)) return prev;
      const copy = new Set(prev);
      copy.add(next);
      return copy;
    });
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
          resetTabsForWorkspace(ws, dispatchTabs);
          try {
            setVaultStatus(await kestrelIpc.vaultStatus());
          } catch (e) {
            showToast(`Vault status error: ${formatIpcError(e)}`);
          }
          try {
            setHistory(await kestrelIpc.historyList(40));
          } catch {
            // history file may not exist yet
          }
        })
        .catch((e) => {
          showToast(`Failed loading workspace: ${formatIpcError(e)}`);
        });
    } else {
      void kestrelIpc.vaultStatus().then(setVaultStatus).catch(() => {});
      void kestrelIpc.historyList(40).then(setHistory).catch(() => {});
    }
  }, [showToast]);

  const saveTabRequest = useCallback(
    async (tabId: string): Promise<boolean> => {
      const targetTab = tabsState.tabs.find((t) => t.tabId === tabId);
      if (!targetTab) return false;
      if (!isTauriRuntime()) {
        setWorkspace((prev) => {
          const existsCol = prev.collections.some((c) => c.slug === targetTab.collectionSlug);
          const nextCollections = existsCol
            ? prev.collections.map((c) => {
                if (c.slug !== targetTab.collectionSlug) return c;
                const existsReq = c.requests.some((r) => r.id === targetTab.request.id);
                return {
                  ...c,
                  requests: existsReq
                    ? c.requests.map((r) => (r.id === targetTab.request.id ? targetTab.request : r))
                    : [...c.requests, targetTab.request],
                };
              })
            : [
                ...prev.collections,
                {
                  version: 1,
                  id: targetTab.collectionSlug,
                  slug: targetTab.collectionSlug,
                  name: targetTab.collectionSlug,
                  auth: { type: "none" as const },
                  variables: [],
                  scripts: {},
                  folders: targetTab.request.folder_path ? [targetTab.request.folder_path] : [],
                  requests: [targetTab.request],
                },
              ];
          return { ...prev, collections: nextCollections };
        });
        dispatchTabs({ type: "MARK_SAVED", tabId: targetTab.tabId });
        showToast(`Saved ${targetTab.request.name} (browser preview)`);
        return true;
      }
      try {
        const ws = normalizeWorkspace(
          await kestrelIpc.saveRequest(targetTab.collectionSlug, targetTab.request)
        );
        setWorkspace(ws);
        dispatchTabs({ type: "MARK_SAVED", tabId: targetTab.tabId });
        showToast(`Saved ${targetTab.request.name}.toml`);
        return true;
      } catch (e) {
        showToast(`Save failed: ${formatIpcError(e)}`);
        return false;
      }
    },
    [tabsState.tabs, showToast]
  );

  const handleSaveRequest = useCallback(async () => {
    if (!activeTab) return;
    await saveTabRequest(activeTab.tabId);
  }, [activeTab, saveTabRequest]);

  const handleRequestCloseTab = useCallback(
    (tabId: string) => {
      const target = tabsState.tabs.find((t) => t.tabId === tabId);
      if (target?.dirty) {
        setPendingCloseTabId(tabId);
      } else {
        dispatchTabs({ type: "CLOSE_TAB", tabId });
      }
    },
    [tabsState.tabs]
  );

  const handleNewRequest = useCallback(
    (collectionSlug: string, folderPath?: string | null) => {
      dispatchTabs({
        type: "NEW_TAB",
        collectionSlug,
        folderPath: folderPath ?? null,
      });
      switchMode("http");
    },
    [switchMode]
  );

  const handleCreateTab = useCallback(() => {
    const colSlug =
      activeTab?.collectionSlug ?? workspace.collections[0]?.slug ?? "getting-started";
    handleNewRequest(colSlug, activeTab?.request.folder_path ?? null);
  }, [activeTab, workspace.collections, handleNewRequest]);

  // Global keyboard shortcuts: ⌘K Palette, ⌘T New Tab, ⌘W Close Tab, ⌘S Save, Esc Modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setPaletteOpen(false);
        return;
      }
      if (anyModalOpen) return;

      if (mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        handleCreateTab();
      } else if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        if (activeTab) handleRequestCloseTab(activeTab.tabId);
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveRequest();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, anyModalOpen, handleCreateTab, handleRequestCloseTab, handleSaveRequest]);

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
      resetTabsForWorkspace(ws, dispatchTabs);
      try {
        setVaultStatus(await kestrelIpc.vaultStatus());
        setHistory(await kestrelIpc.historyList(40));
      } catch {
        // non-fatal
      }
      showToast(`Opened workspace '${ws.manifest.name}'`);
    } catch (e) {
      showToast(`Failed opening workspace: ${formatIpcError(e)}`);
    }
  }, [showToast]);

  const handleOpenRequestInTab = useCallback(
    (collectionSlug: string, request: SavedRequest) => {
      dispatchTabs({ type: "OPEN_REQUEST", collectionSlug, request });
      switchMode("http");
    },
    [switchMode]
  );

  // Collection & Folder CRUD callbacks
  const handleCreateCollection = useCallback(
    async (name: string, description: string) => {
      const slug = slugifyName(name);
      const col: Collection = {
        version: 1,
        id: generateId("col"),
        slug,
        name,
        description: description || null,
        auth: { type: "none" },
        variables: [],
        scripts: {},
        folders: [],
        requests: [],
      };
      if (isTauriRuntime()) {
        const ws = normalizeWorkspace(await kestrelIpc.saveCollection(col));
        setWorkspace(ws);
      } else {
        setWorkspace((prev) => ({
          ...prev,
          collections: [...prev.collections, col],
        }));
      }
      showToast(`Created collection '${name}'`);
    },
    [showToast]
  );

  const handleDeleteCollection = useCallback(
    async (collectionSlug: string) => {
      let nextWs: Workspace;
      if (isTauriRuntime()) {
        nextWs = normalizeWorkspace(await kestrelIpc.deleteCollection(collectionSlug));
        setWorkspace(nextWs);
      } else {
        nextWs = {
          ...workspace,
          collections: workspace.collections.filter((c) => c.slug !== collectionSlug),
        };
        setWorkspace(nextWs);
      }
      dispatchTabs({
        type: "CLOSE_COLLECTION_TABS",
        collectionSlug,
        fallbackCollectionSlug: nextWs.collections[0]?.slug ?? "getting-started",
      });
      showToast(`Deleted collection '${collectionSlug}'`);
    },
    [workspace, showToast]
  );

  const handleExportCollection = useCallback(
    async (collectionSlug: string) => {
      try {
        const json = isTauriRuntime()
          ? await kestrelIpc.exportPostman(collectionSlug)
          : JSON.stringify(
              workspace.collections.find((c) => c.slug === collectionSlug) ?? {},
              null,
              2
            );
        await navigator.clipboard.writeText(json);
        showToast(`Copied Postman v2.1 JSON for '${collectionSlug}' to clipboard`);
      } catch (e) {
        showToast(`Export failed: ${formatIpcError(e)}`);
      }
    },
    [workspace.collections, showToast]
  );

  const handleCreateFolder = useCallback(
    async (collectionSlug: string, folderPath: string) => {
      if (isTauriRuntime()) {
        const ws = normalizeWorkspace(await kestrelIpc.createFolder(collectionSlug, folderPath));
        setWorkspace(ws);
      } else {
        const clean = folderPath
          .split("/")
          .map((s) => slugifyName(s))
          .filter(Boolean)
          .join("/");
        setWorkspace((prev) => ({
          ...prev,
          collections: prev.collections.map((c) =>
            c.slug === collectionSlug
              ? {
                  ...c,
                  folders: Array.from(new Set([...(c.folders ?? []), clean])).sort(),
                }
              : c
          ),
        }));
      }
      showToast(`Created folder '${folderPath}'`);
    },
    [showToast]
  );

  const handleRenameFolder = useCallback(
    async (collectionSlug: string, oldPath: string, newPath: string) => {
      if (isTauriRuntime()) {
        const ws = normalizeWorkspace(
          await kestrelIpc.renameFolder(collectionSlug, oldPath, newPath)
        );
        setWorkspace(ws);
      } else {
        setWorkspace((prev) => ({
          ...prev,
          collections: prev.collections.map((c) => {
            if (c.slug !== collectionSlug) return c;
            const remap = (p: string) =>
              p === oldPath ? newPath : p.startsWith(`${oldPath}/`) ? `${newPath}${p.slice(oldPath.length)}` : p;
            return {
              ...c,
              folders: (c.folders ?? []).map(remap),
              requests: c.requests.map((r) =>
                r.folder_path ? { ...r, folder_path: remap(r.folder_path) } : r
              ),
            };
          }),
        }));
      }
      showToast(`Renamed folder '${oldPath}' -> '${newPath}'`);
    },
    [showToast]
  );

  const handleDeleteFolder = useCallback(
    async (collectionSlug: string, folderPath: string) => {
      if (isTauriRuntime()) {
        const ws = normalizeWorkspace(await kestrelIpc.deleteFolder(collectionSlug, folderPath));
        setWorkspace(ws);
      } else {
        setWorkspace((prev) => ({
          ...prev,
          collections: prev.collections.map((c) =>
            c.slug === collectionSlug
              ? {
                  ...c,
                  folders: (c.folders ?? []).filter(
                    (f) => f !== folderPath && !f.startsWith(`${folderPath}/`)
                  ),
                  requests: c.requests.filter(
                    (r) =>
                      r.folder_path !== folderPath &&
                      !(r.folder_path ?? "").startsWith(`${folderPath}/`)
                  ),
                }
              : c
          ),
        }));
      }
      showToast(`Deleted folder '${folderPath}'`);
    },
    [showToast]
  );

  const handleMoveRequest = useCallback(
    async (
      fromCollectionSlug: string,
      requestId: string,
      toCollectionSlug: string,
      toFolderPath: string | null
    ) => {
      try {
        if (isTauriRuntime()) {
          const ws = normalizeWorkspace(
            await kestrelIpc.moveRequest(
              fromCollectionSlug,
              requestId,
              toCollectionSlug,
              toFolderPath
            )
          );
          setWorkspace(ws);
        } else {
          setWorkspace((prev) => {
            const srcCol = prev.collections.find((c) => c.slug === fromCollectionSlug);
            const moving = srcCol?.requests.find((r) => r.id === requestId);
            if (!moving) return prev;
            const updatedReq: SavedRequest = { ...moving, folder_path: toFolderPath };
            return {
              ...prev,
              collections: prev.collections.map((c) => {
                if (c.slug === fromCollectionSlug && c.slug === toCollectionSlug) {
                  return {
                    ...c,
                    requests: c.requests.map((r) => (r.id === requestId ? updatedReq : r)),
                  };
                }
                if (c.slug === fromCollectionSlug) {
                  return { ...c, requests: c.requests.filter((r) => r.id !== requestId) };
                }
                if (c.slug === toCollectionSlug) {
                  return { ...c, requests: [...c.requests, updatedReq] };
                }
                return c;
              }),
            };
          });
        }
        dispatchTabs({
          type: "SYNC_MOVED_REQUEST",
          requestId,
          toCollectionSlug,
          toFolderPath,
        });
        showToast(
          `Moved request to ${toCollectionSlug}${toFolderPath ? `/${toFolderPath}` : ""}`
        );
      } catch (e) {
        showToast(`Move failed: ${formatIpcError(e)}`);
        throw e;
      }
    },
    [showToast]
  );

  const handleDuplicateRequest = useCallback(
    async (collectionSlug: string, req: SavedRequest) => {
      const copy: SavedRequest = {
        ...structuredClone(req),
        id: generateId("req"),
        name: `${req.name} (Copy)`,
      };
      if (isTauriRuntime()) {
        try {
          const ws = normalizeWorkspace(await kestrelIpc.saveRequest(collectionSlug, copy));
          setWorkspace(ws);
        } catch (e) {
          showToast(`Duplicate failed: ${formatIpcError(e)}`);
          return;
        }
      } else {
        setWorkspace((prev) => ({
          ...prev,
          collections: prev.collections.map((c) =>
            c.slug === collectionSlug ? { ...c, requests: [...c.requests, copy] } : c
          ),
        }));
      }
      dispatchTabs({ type: "OPEN_REQUEST", collectionSlug, request: copy });
      switchMode("http");
      showToast(`Duplicated '${req.name}'`);
    },
    [showToast, switchMode]
  );

  const handleDeleteRequest = useCallback(
    async (collectionSlug: string, req: SavedRequest) => {
      if (isTauriRuntime()) {
        const ws = normalizeWorkspace(await kestrelIpc.deleteRequest(collectionSlug, req.id));
        setWorkspace(ws);
      } else {
        setWorkspace((prev) => ({
          ...prev,
          collections: prev.collections.map((c) =>
            c.slug === collectionSlug
              ? { ...c, requests: c.requests.filter((r) => r.id !== req.id) }
              : c
          ),
        }));
      }
      dispatchTabs({
        type: "CLOSE_REQUEST_BY_ID",
        collectionSlug,
        requestId: req.id,
      });
      showToast(`Deleted '${req.name}'`);
    },
    [showToast]
  );

  const handleReplayHistory = useCallback(
    (entry: HistoryEntry) => {
      const replayReq: SavedRequest = {
        ...createBlankRequest(),
        name: entry.request_name ?? `${entry.method} Replay`,
        http: {
          method: entry.method as NonNullable<SavedRequest["http"]>["method"],
          url: entry.url,
          query: [],
          headers: [],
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
      };
      dispatchTabs({
        type: "NEW_TAB",
        collectionSlug: workspace.collections[0]?.slug ?? "getting-started",
        initialRequest: replayReq,
        dirty: true,
      });
      switchMode("http");
    },
    [workspace.collections, switchMode]
  );

  const handleClearHistory = useCallback(async () => {
    if (isTauriRuntime()) {
      await kestrelIpc.historyClear();
    }
    setHistory([]);
    showToast("Cleared request history");
  }, [showToast]);

  const handleExecuted = useCallback(
    (tabId: string, outcome: ExecutionOutcome) => {
      dispatchTabs({ type: "RECORD_OUTCOME", tabId, outcome });
      if (outcome.env_updates && outcome.env_updates.length > 0) {
        if (isTauriRuntime()) {
          void kestrelIpc
            .workspaceOpen(workspace.root_path)
            .then((ws) => setWorkspace(normalizeWorkspace(ws)))
            .catch(() => {});
        }
        showToast(
          `Updated ${outcome.env_updates.length} environment variable(s) via pm.environment`
        );
      }
      void kestrelIpc.historyList(40).then(setHistory).catch(() => {});
    },
    [workspace.root_path, showToast]
  );

  const handleSwitchEnvironment = useCallback(
    async (envName: string | null) => {
      const prevEnv = workspace.manifest.active_environment ?? null;
      setWorkspace((prev) => ({
        ...prev,
        manifest: { ...prev.manifest, active_environment: envName },
      }));
      if (isTauriRuntime()) {
        try {
          const ws = normalizeWorkspace(await kestrelIpc.setActiveEnv(envName));
          setWorkspace(ws);
        } catch (e) {
          setWorkspace((prev) => ({
            ...prev,
            manifest: { ...prev.manifest, active_environment: prevEnv },
          }));
          showToast(`Failed switching environment: ${formatIpcError(e)}`);
        }
      }
    },
    [workspace.manifest.active_environment, showToast]
  );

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
          hint: `${req.http?.method ?? req.protocol.toUpperCase()} · ${col.name}${
            req.folder_path ? `/${req.folder_path}` : ""
          }`,
          keywords: `${req.http?.url ?? ""} ${col.slug} ${req.folder_path ?? ""} ${(
            req.tags ?? []
          ).join(" ")}`,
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
          void handleSwitchEnvironment(env.name);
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
        onSelect: () => switchMode("http"),
      },
      {
        id: "mode-realtime",
        label: "Open WebSocket & SSE Workbench",
        category: "Workbench",
        keywords: "websocket ws sse stream realtime",
        onSelect: () => switchMode("realtime"),
      },
      {
        id: "mode-grpc",
        label: "Open Dynamic gRPC Studio (Reflection + Streaming)",
        category: "Workbench",
        keywords: "grpc proto reflection streaming",
        onSelect: () => switchMode("grpc"),
      },
      {
        id: "mode-runner",
        label: "Open Collection Runner & Load Tester",
        category: "Workbench",
        keywords: "runner load test benchmark hdr",
        onSelect: () => switchMode("runner"),
      },
      {
        id: "mode-mock",
        label: "Open Local Mock Server",
        category: "Workbench",
        keywords: "mock server axum routes",
        onSelect: () => switchMode("mock"),
      },
      {
        id: "mode-proxy",
        label: "Open HTTP Proxy Interceptor",
        category: "Workbench",
        keywords: "proxy intercept capture charles traffic",
        onSelect: () => switchMode("proxy"),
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
          if (activeTab) handleRequestCloseTab(activeTab.tabId);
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
        id: "act-envs",
        label: "Manage Environments & Variables",
        category: "Env",
        keywords: "environment variable base_url staging prod",
        onSelect: () => setEnvModalOpen(true),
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
    handleSwitchEnvironment,
    switchMode,
    handleCreateTab,
    handleRequestCloseTab,
    handleSaveRequest,
    openWorkspaceFromFinder,
    activeTab,
    showToast,
  ]);

  const previousBodyForDiff =
    activeTab && activeTab.previousBodies.length >= 2
      ? activeTab.previousBodies[activeTab.previousBodies.length - 2]
      : null;

  const pendingCloseTab = pendingCloseTabId
    ? tabsState.tabs.find((t) => t.tabId === pendingCloseTabId) ?? null
    : null;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-fg-primary">
      <a
        href="#kestrel-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-[6px] focus:bg-accent focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-accent-fg"
      >
        Skip to main workbench
      </a>

      {/* Top Studio Header */}
      <header className="flex h-11 items-center justify-between gap-3 border-b border-border-subtle bg-surface-1 px-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={kestrelMark}
            alt=""
            aria-hidden="true"
            width={28}
            height={28}
            draggable={false}
            className="h-7 w-7 shrink-0 select-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
          />
          <h1 className="font-display text-sm font-bold tracking-tight">KESTREL</h1>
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
            className="flex h-7 items-center gap-2 whitespace-nowrap shrink-0 rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-muted hover:border-border-strong hover:text-fg-primary transition-colors cursor-pointer"
          >
            <Command className="h-3 w-3 text-accent" aria-hidden="true" />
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
            <FolderGit2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span className="max-w-[140px] truncate">{workspace.manifest.name}</span>
            <span className="text-fg-muted">· Open</span>
          </Button>

          <div className="flex items-center gap-1">
            <select
              value={workspace.manifest.active_environment ?? ""}
              onChange={(e) => void handleSwitchEnvironment(e.target.value || null)}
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
              size="icon"
              variant="secondary"
              onClick={() => setEnvModalOpen(true)}
              title="Manage Environments & Variables"
              aria-label="Manage Environments and Variables"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <Button
            size="xs"
            variant={vaultStatus.unlocked ? "success" : "secondary"}
            onClick={() => setVaultOpen(true)}
            title="Encrypted local secrets (.kestrel.vault)"
          >
            {vaultStatus.unlocked ? (
              <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Vault
          </Button>

          <Button size="xs" variant="secondary" onClick={() => setImportOpen(true)}>
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Import
          </Button>

          <Button
            size="icon"
            variant="ghost"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle theme"
          >
            {darkMode ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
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
              onClick={() => switchMode(id)}
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-[7px] transition-colors cursor-pointer",
                mode === id
                  ? "bg-accent/18 text-accent border border-accent/35"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg-primary"
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </button>
          ))}
        </nav>

        {/* Collections / Nested Folders Tree & History Sidebar */}
        <WorkspaceSidebar
          workspace={workspace}
          activeCollectionSlug={activeTab?.collectionSlug}
          activeRequestId={activeTab?.request.id}
          isHttpMode={mode === "http"}
          history={history}
          onOpenRequest={handleOpenRequestInTab}
          onNewRequest={handleNewRequest}
          onDuplicateRequest={handleDuplicateRequest}
          onDeleteRequest={handleDeleteRequest}
          onMoveRequest={handleMoveRequest}
          onCreateCollection={handleCreateCollection}
          onDeleteCollection={handleDeleteCollection}
          onExportCollection={handleExportCollection}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onReplayHistory={handleReplayHistory}
          onClearHistory={handleClearHistory}
        />

        {/* Active Workbench Stage (lazy-mounted & kept alive so Mock/WS/SSE/gRPC state is preserved) */}
        <main id="kestrel-main" className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          <div className={mode === "http" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
            {activeTab && (
              <>
                <TabBar
                  tabs={tabsState.tabs}
                  activeTabId={activeTab.tabId}
                  onActivate={(tabId) => dispatchTabs({ type: "ACTIVATE_TAB", tabId })}
                  onClose={handleRequestCloseTab}
                  onNewTab={handleCreateTab}
                />
                <RequestStudio
                  key={activeTab.tabId}
                  request={activeTab.request}
                  collectionId={activeCollection?.id ?? null}
                  collectionLabel={
                    activeCollection
                      ? `${activeCollection.name}${
                          activeTab.request.folder_path ? ` / ${activeTab.request.folder_path}` : ""
                        }`
                      : activeTab.collectionSlug
                  }
                  activeEnvName={workspace.manifest.active_environment ?? null}
                  variables={variableCatalog}
                  initialOutcome={activeTab.lastOutcome}
                  onChangeRequest={(next) =>
                    dispatchTabs({
                      type: "UPDATE_REQUEST",
                      tabId: activeTab.tabId,
                      request: next,
                    })
                  }
                  onSave={handleSaveRequest}
                  onExecuted={(outcome) => handleExecuted(activeTab.tabId, outcome)}
                  previousBodyForDiff={previousBodyForDiff}
                />
              </>
            )}
          </div>

          {mountedModes.has("realtime") && (
            <div className={mode === "realtime" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
              <RealtimeWorkbench variables={variableCatalog} />
            </div>
          )}

          {mountedModes.has("grpc") && (
            <div className={mode === "grpc" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
              <GrpcStudio />
            </div>
          )}

          {mountedModes.has("runner") && (
            <div className={mode === "runner" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
              <RunnerAndLoadPanel workspace={workspace} />
            </div>
          )}

          {mountedModes.has("mock") && (
            <div className={mode === "mock" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
              <MockServerPanel />
            </div>
          )}

          {mountedModes.has("proxy") && (
            <div className={mode === "proxy" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "hidden"}>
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
            </div>
          )}
        </main>
      </div>

      {/* Modals, Command Palette & Persistent Live Toast Region */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={commandItems}
      />
      <EnvironmentModal
        open={envModalOpen}
        onClose={() => setEnvModalOpen(false)}
        workspace={workspace}
        onWorkspaceUpdated={setWorkspace}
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
        defaultTargetCollection={activeTab?.collectionSlug ?? "imported"}
        onImported={(ws) => {
          setWorkspace(normalizeWorkspace(ws));
          showToast("Imported successfully into workspace");
        }}
      />

      {/* Dirty Tab Close Confirmation */}
      <Dialog
        open={pendingCloseTab !== null}
        onClose={() => setPendingCloseTabId(null)}
        title="Unsaved Changes"
        maxWidthClass="max-w-md"
      >
        <div className="p-4 space-y-4">
          <p className="text-xs text-fg-secondary">
            <strong className="text-fg-primary">{pendingCloseTab?.request.name}</strong> has unsaved
            changes. Do you want to save to <code className="font-mono">.toml</code> before closing?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPendingCloseTabId(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (pendingCloseTabId) {
                  dispatchTabs({ type: "CLOSE_TAB", tabId: pendingCloseTabId });
                }
                setPendingCloseTabId(null);
              }}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!pendingCloseTabId) return;
                const idToClose = pendingCloseTabId;
                void saveTabRequest(idToClose).then((ok) => {
                  if (ok) {
                    dispatchTabs({ type: "CLOSE_TAB", tabId: idToClose });
                    setPendingCloseTabId(null);
                  }
                });
              }}
            >
              Save &amp; Close
            </Button>
          </div>
        </div>
      </Dialog>

      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 pointer-events-none"
      >
        {toast && (
          <div className="rounded-[8px] border border-border-strong bg-surface-2 px-3.5 py-2 text-xs font-medium text-fg-primary shadow-lg pointer-events-auto">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
