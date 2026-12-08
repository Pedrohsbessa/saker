import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  History,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import { cn } from "../lib/cn";
import { buildCollectionFolderTree, type FolderTreeNode } from "../lib/folderTree";
import type { Collection, HistoryEntry, SavedRequest, Workspace } from "../lib/types";
import { Button, MethodBadge } from "./ui/primitives";
import { WorkspaceSidebarModals, type SidebarModalState } from "./WorkspaceSidebarModals";

interface DragPayload {
  fromCollectionSlug: string;
  requestId: string;
}

interface WorkspaceSidebarProps {
  workspace: Workspace;
  activeCollectionSlug?: string;
  activeRequestId?: string;
  isHttpMode: boolean;
  history: HistoryEntry[];
  onOpenRequest: (collectionSlug: string, request: SavedRequest) => void;
  onNewRequest: (collectionSlug: string, folderPath?: string | null) => void;
  onDuplicateRequest: (collectionSlug: string, request: SavedRequest) => Promise<void>;
  onDeleteRequest: (collectionSlug: string, request: SavedRequest) => Promise<void>;
  onMoveRequest: (
    fromCollectionSlug: string,
    requestId: string,
    toCollectionSlug: string,
    toFolderPath: string | null
  ) => Promise<void>;
  onCreateCollection: (name: string, description: string) => Promise<void>;
  onDeleteCollection: (collectionSlug: string) => Promise<void>;
  onExportCollection: (collectionSlug: string) => Promise<void>;
  onCreateFolder: (collectionSlug: string, folderPath: string) => Promise<void>;
  onRenameFolder: (collectionSlug: string, oldPath: string, newPath: string) => Promise<void>;
  onDeleteFolder: (collectionSlug: string, folderPath: string) => Promise<void>;
  onReplayHistory: (entry: HistoryEntry) => void;
  onClearHistory: () => Promise<void>;
}

export function WorkspaceSidebar({
  workspace,
  activeCollectionSlug,
  activeRequestId,
  isHttpMode,
  history,
  onOpenRequest,
  onNewRequest,
  onDuplicateRequest,
  onDeleteRequest,
  onMoveRequest,
  onCreateCollection,
  onDeleteCollection,
  onExportCollection,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onReplayHistory,
  onClearHistory,
}: WorkspaceSidebarProps) {
  const [sidebarTab, setSidebarTab] = useState<"collections" | "history">("collections");
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [modal, setModal] = useState<SidebarModalState>({ kind: "none" });

  const isSearching = searchQuery.trim().length > 0;

  const builtTrees = useMemo(
    () =>
      workspace.collections.map((col) => ({
        col,
        tree: buildCollectionFolderTree(col, searchQuery),
      })),
    [workspace.collections, searchQuery]
  );

  const visibleTrees = useMemo(() => {
    if (!isSearching) return builtTrees;
    return builtTrees.filter(
      ({ tree }) =>
        tree.matchesCollectionName || tree.totalMatched > 0 || tree.folders.length > 0
    );
  }, [builtTrees, isSearching]);

  const toggleCollection = (slug: string) => {
    setCollapsedCols((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  };

  const toggleFolder = (key: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDragStart = (e: DragEvent, fromCollectionSlug: string, requestId: string) => {
    const payload: DragPayload = { fromCollectionSlug, requestId };
    e.dataTransfer.setData("application/x-kestrel-request", JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: DragEvent, key: string) => {
    if (e.dataTransfer.types.includes("application/x-kestrel-request")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dropTargetKey !== key) setDropTargetKey(key);
    }
  };

  const handleDrop = (e: DragEvent, toCollectionSlug: string, toFolderPath: string | null) => {
    e.preventDefault();
    setDropTargetKey(null);
    const raw = e.dataTransfer.getData("application/x-kestrel-request");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as DragPayload;
      if (!parsed.requestId || !parsed.fromCollectionSlug) return;
      void onMoveRequest(parsed.fromCollectionSlug, parsed.requestId, toCollectionSlug, toFolderPath);
    } catch {
      // ignore invalid drag payload
    }
  };

  const renderRequestRow = (col: Collection, req: SavedRequest, depth: number) => {
    const selected =
      isHttpMode && req.id === activeRequestId && col.slug === activeCollectionSlug;
    return (
      <div
        key={`${col.slug}:${req.id}`}
        draggable
        onDragStart={(e) => handleDragStart(e, col.slug, req.id)}
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
        className={cn(
          "group flex items-center gap-1 rounded-[6px] pr-1 transition-colors",
          selected
            ? "bg-surface-3 text-fg-primary font-medium"
            : "text-fg-secondary hover:bg-surface-2 hover:text-fg-primary"
        )}
      >
        <button
          type="button"
          onClick={() => onOpenRequest(col.slug, req)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-1 text-left text-xs cursor-pointer"
        >
          <MethodBadge
            method={req.http?.method ?? req.protocol.toUpperCase()}
            className="w-10 shrink-0 text-center px-1 text-[9px]"
          />
          <span className="truncate">{req.name}</span>
        </button>
        <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="Move to collection or folder"
            aria-label={`Move ${req.name}`}
            onClick={() =>
              setModal({
                kind: "move-request",
                fromCollectionSlug: col.slug,
                request: req,
              })
            }
            className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
          >
            <FolderInput className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Duplicate request"
            aria-label={`Duplicate ${req.name}`}
            onClick={() => void onDuplicateRequest(col.slug, req)}
            className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
          >
            <Copy className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            title="Delete request"
            aria-label={`Delete ${req.name}`}
            onClick={() =>
              setModal({
                kind: "confirm-delete",
                title: `Delete "${req.name}"?`,
                description:
                  "This removes the request .toml file from disk immediately. You can restore it via Git if tracked.",
                confirmLabel: "Delete Request",
                onConfirm: () => onDeleteRequest(col.slug, req),
              })
            }
            className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-danger/15 hover:text-danger cursor-pointer"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  };

  const renderFolderNode = (col: Collection, node: FolderTreeNode, depth: number) => {
    const key = `${col.slug}/${node.fullPath}`;
    const isCollapsed = !isSearching && collapsedFolders.has(key);
    const isDropOver = dropTargetKey === key;

    return (
      <div key={key} className="space-y-0.5">
        <div
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
          onDragOver={(e) => handleDragOver(e, key)}
          onDragLeave={() => {
            if (dropTargetKey === key) setDropTargetKey(null);
          }}
          onDrop={(e) => handleDrop(e, col.slug, node.fullPath)}
          className={cn(
            "group flex items-center gap-1 rounded-[6px] pr-1 py-1 text-xs transition-colors",
            isDropOver
              ? "bg-accent/15 ring-1 ring-accent text-fg-primary"
              : "text-fg-secondary hover:bg-surface-2 hover:text-fg-primary"
          )}
        >
          <button
            type="button"
            onClick={() => toggleFolder(key)}
            aria-expanded={!isCollapsed}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5 text-fg-muted shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-fg-muted shrink-0" aria-hidden="true" />
            )}
            {isCollapsed ? (
              <Folder className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
            )}
            <span className="truncate font-medium">{node.name}</span>
            <span className="font-mono text-[10px] text-fg-muted tabular-nums ml-auto pr-1">
              {node.totalRequests}
            </span>
          </button>

          <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title="New request in folder"
              aria-label={`New request in ${node.fullPath}`}
              onClick={() => onNewRequest(col.slug, node.fullPath)}
              className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="New subfolder"
              aria-label={`New subfolder in ${node.fullPath}`}
              onClick={() =>
                setModal({
                  kind: "new-folder",
                  collectionSlug: col.slug,
                  collectionName: col.name,
                  parentPath: node.fullPath,
                })
              }
              className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
            >
              <FolderPlus className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="Rename folder"
              aria-label={`Rename folder ${node.fullPath}`}
              onClick={() =>
                setModal({
                  kind: "rename-folder",
                  collectionSlug: col.slug,
                  oldPath: node.fullPath,
                })
              }
              className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="Delete folder"
              aria-label={`Delete folder ${node.fullPath}`}
              onClick={() =>
                setModal({
                  kind: "confirm-delete",
                  title: `Delete folder "${node.fullPath}"?`,
                  description: `Removes folder "${node.fullPath}" and its ${node.totalRequests} request(s) from "${col.name}".`,
                  confirmLabel: "Delete Folder",
                  onConfirm: () => onDeleteFolder(col.slug, node.fullPath),
                })
              }
              className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-danger/15 hover:text-danger cursor-pointer"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div className="space-y-0.5">
            {node.folders.map((child) => renderFolderNode(col, child, depth + 1))}
            {node.requests.map((req) => renderRequestRow(col, req, depth + 1))}
            {node.folders.length === 0 && node.requests.length === 0 && (
              <div
                style={{ paddingLeft: `${(depth + 1) * 12 + 12}px` }}
                className="py-1 text-[11px] italic text-fg-muted"
              >
                Empty folder — drop request or click +
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Workspace collections and history"
      className="flex w-72 flex-col border-r border-border-subtle bg-surface-1 shrink-0 min-h-0"
    >
      {/* Sidebar Tabs + Primary Actions */}
      <div className="flex items-center justify-between border-b border-border-subtle px-2.5 py-2 shrink-0">
        <div role="tablist" aria-label="Sidebar view" className="flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "collections"}
            onClick={() => setSidebarTab("collections")}
            className={cn(
              "rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer transition-colors",
              sidebarTab === "collections"
                ? "bg-surface-3 text-fg-primary"
                : "text-fg-muted hover:text-fg-secondary"
            )}
          >
            Collections
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "history"}
            onClick={() => setSidebarTab("history")}
            className={cn(
              "flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium cursor-pointer transition-colors",
              sidebarTab === "history"
                ? "bg-surface-3 text-fg-primary"
                : "text-fg-muted hover:text-fg-secondary"
            )}
          >
            <History className="h-3 w-3" aria-hidden="true" />
            History
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {sidebarTab === "history" && history.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                setModal({
                  kind: "confirm-delete",
                  title: "Clear execution history?",
                  description: "Removes all recorded local request runs from .kestrel/history.jsonl.",
                  confirmLabel: "Clear History",
                  onConfirm: onClearHistory,
                })
              }
              title="Clear request history"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              Clear
            </Button>
          )}
        </div>
      </div>

      {/* Collections Quick Actions & Filter Bar */}
      {sidebarTab === "collections" && (
        <div className="border-b border-border-subtle px-2.5 py-2 space-y-2 shrink-0">
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => setModal({ kind: "new-collection" })}
              title="Create new project group / collection"
            >
              <Layers className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
              New Group
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() =>
                onNewRequest(
                  activeCollectionSlug ?? workspace.collections[0]?.slug ?? "getting-started"
                )
              }
              title="New Request Tab (⌘T)"
            >
              <Plus className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
              New Request
            </Button>
          </div>
          <div className="flex items-center gap-1.5 rounded-[6px] border border-border-subtle bg-surface-2 px-2 py-1 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/40">
            <Search className="h-3 w-3 text-fg-muted shrink-0" aria-hidden="true" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter groups, folders, requests..."
              aria-label="Filter collections, folders, and requests"
              className="flex-1 bg-transparent text-xs text-fg-primary placeholder:text-fg-muted focus:outline-none min-w-0"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setSearchQuery("")}
                className="text-fg-muted hover:text-fg-primary cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-auto p-2 space-y-2.5">
        {sidebarTab === "collections" ? (
          workspace.collections.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-border-strong p-4 text-center space-y-2.5">
              <Layers className="h-6 w-6 text-fg-muted mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-fg-primary">No collections yet</p>
                <p className="text-[11px] text-fg-muted">
                  Group your APIs by project (e.g. proj1, proj2) with nested folders saved as real Git files.
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={() => setModal({ kind: "new-collection" })}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create First Collection
              </Button>
            </div>
          ) : visibleTrees.length === 0 ? (
            <div className="p-4 text-center space-y-2">
              <p className="text-xs text-fg-muted">No matches for &ldquo;{searchQuery}&rdquo;</p>
              <Button size="xs" variant="secondary" onClick={() => setSearchQuery("")}>
                Clear filter
              </Button>
            </div>
          ) : (
            visibleTrees.map(({ col, tree }) => {
              const isCollapsed = !isSearching && collapsedCols.has(col.slug);
              const colDropKey = `col:${col.slug}`;
              const isDropOver = dropTargetKey === colDropKey;

              return (
                <div key={col.id} className="space-y-0.5">
                  <div
                    onDragOver={(e) => handleDragOver(e, colDropKey)}
                    onDragLeave={() => {
                      if (dropTargetKey === colDropKey) setDropTargetKey(null);
                    }}
                    onDrop={(e) => handleDrop(e, col.slug, null)}
                    className={cn(
                      "group flex items-center gap-1 rounded-[6px] px-1.5 py-1 transition-colors",
                      isDropOver
                        ? "bg-accent/15 ring-1 ring-accent"
                        : "hover:bg-surface-2"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleCollection(col.slug)}
                      aria-expanded={!isCollapsed}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wider text-fg-secondary cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 text-fg-muted shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-fg-muted shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{col.name}</span>
                      <span className="font-mono text-[10px] text-fg-muted tabular-nums ml-auto pr-1">
                        {col.requests.length}
                      </span>
                    </button>

                    <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="New request in collection"
                        aria-label={`New request in ${col.name}`}
                        onClick={() => onNewRequest(col.slug, null)}
                        className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        title="New folder in collection"
                        aria-label={`New folder in ${col.name}`}
                        onClick={() =>
                          setModal({
                            kind: "new-folder",
                            collectionSlug: col.slug,
                            collectionName: col.name,
                          })
                        }
                        className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
                      >
                        <FolderPlus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        title="Export collection as Postman v2.1 JSON"
                        aria-label={`Export ${col.name} as Postman`}
                        onClick={() => void onExportCollection(col.slug)}
                        className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-surface-3 hover:text-fg-primary cursor-pointer"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        title="Delete collection"
                        aria-label={`Delete collection ${col.name}`}
                        onClick={() =>
                          setModal({
                            kind: "confirm-delete",
                            title: `Delete collection "${col.name}"?`,
                            description: `Deletes collections/${col.slug}/ and all ${col.requests.length} request(s) inside it.`,
                            confirmLabel: "Delete Collection",
                            onConfirm: () => onDeleteCollection(col.slug),
                          })
                        }
                        className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-danger/15 hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="space-y-0.5">
                      {tree.folders.map((folderNode) => renderFolderNode(col, folderNode, 1))}
                      {tree.rootRequests.map((req) => renderRequestRow(col, req, 1))}
                      {tree.folders.length === 0 && tree.rootRequests.length === 0 && (
                        <div className="pl-5 py-1 flex items-center gap-2 text-[11px] text-fg-muted">
                          <span>Empty group</span>
                          <button
                            type="button"
                            onClick={() =>
                              setModal({
                                kind: "new-folder",
                                collectionSlug: col.slug,
                                collectionName: col.name,
                              })
                            }
                            className="text-accent hover:underline cursor-pointer"
                          >
                            + Folder
                          </button>
                          <button
                            type="button"
                            onClick={() => onNewRequest(col.slug, null)}
                            className="text-accent hover:underline cursor-pointer"
                          >
                            + Request
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : history.length === 0 ? (
          <p className="p-4 text-center text-xs text-fg-muted">
            No recorded history yet. Send a request to track runs here.
          </p>
        ) : (
          history.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onReplayHistory(h)}
              className="w-full text-left rounded-[6px] border border-border-subtle bg-surface-2 hover:border-border-strong p-2 space-y-1 text-xs transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <MethodBadge method={h.method} />
                <span className="font-mono text-[10px] text-fg-muted tabular-nums">
                  {h.status} · {h.duration_ms}ms
                </span>
              </div>
              <div className="font-mono text-[11px] text-fg-primary truncate">{h.url}</div>
              {h.request_name && (
                <div className="text-[10px] text-fg-muted truncate">{h.request_name}</div>
              )}
            </button>
          ))
        )}
      </div>

      <WorkspaceSidebarModals
        modal={modal}
        collections={workspace.collections}
        onClose={() => setModal({ kind: "none" })}
        onCreateCollection={onCreateCollection}
        onCreateFolder={onCreateFolder}
        onRenameFolder={onRenameFolder}
        onMoveRequest={onMoveRequest}
      />
    </aside>
  );
}
