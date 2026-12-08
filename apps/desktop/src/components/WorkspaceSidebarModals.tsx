import { FolderInput, FolderPlus, Layers, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { listAllFolderPaths } from "../lib/folderTree";
import type { Collection, SavedRequest } from "../lib/types";
import { Dialog } from "./ui/Dialog";
import { Button, Input } from "./ui/primitives";

export type SidebarModalState =
  | { kind: "none" }
  | { kind: "new-collection" }
  | { kind: "new-folder"; collectionSlug: string; collectionName: string; parentPath?: string }
  | { kind: "rename-folder"; collectionSlug: string; oldPath: string }
  | { kind: "move-request"; fromCollectionSlug: string; request: SavedRequest }
  | {
      kind: "confirm-delete";
      title: string;
      description: string;
      confirmLabel: string;
      onConfirm: () => Promise<void>;
    };

interface WorkspaceSidebarModalsProps {
  modal: SidebarModalState;
  collections: Collection[];
  onClose: () => void;
  onCreateCollection: (name: string, description: string) => Promise<void>;
  onCreateFolder: (collectionSlug: string, folderPath: string) => Promise<void>;
  onRenameFolder: (collectionSlug: string, oldPath: string, newPath: string) => Promise<void>;
  onMoveRequest: (
    fromCollectionSlug: string,
    requestId: string,
    toCollectionSlug: string,
    toFolderPath: string | null
  ) => Promise<void>;
}

export function WorkspaceSidebarModals({
  modal,
  collections,
  onClose,
  onCreateCollection,
  onCreateFolder,
  onRenameFolder,
  onMoveRequest,
}: WorkspaceSidebarModalsProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [targetCol, setTargetCol] = useState("");
  const [targetFolder, setTargetFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const nameId = useId();
  const descId = useId();
  const colId = useId();
  const folderId = useId();

  useEffect(() => {
    setErr(null);
    setBusy(false);
    if (modal.kind === "new-collection") {
      setName("");
      setDescription("");
    } else if (modal.kind === "new-folder") {
      setName(modal.parentPath ? `${modal.parentPath}/` : "");
    } else if (modal.kind === "rename-folder") {
      setName(modal.oldPath);
    } else if (modal.kind === "move-request") {
      setTargetCol(modal.fromCollectionSlug);
      setTargetFolder(modal.request.folder_path ?? "");
    }
  }, [modal]);

  if (modal.kind === "none") return null;

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (modal.kind === "new-collection") {
    return (
      <Dialog
        open
        onClose={onClose}
        title="New Collection (Project Group)"
        icon={<Layers className="h-4 w-4 text-accent" />}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void runAction(() => onCreateCollection(name.trim(), description.trim()));
          }}
          className="p-4 space-y-3"
        >
          <p className="text-xs text-fg-muted">
            Creates a real Git-friendly folder under <code className="font-mono text-fg-secondary">collections/</code> (e.g. <code className="font-mono">proj1</code>, <code className="font-mono">proj2</code>).
          </p>
          <div>
            <label htmlFor={nameId} className="mb-1 block text-xs font-medium text-fg-secondary">
              Collection Name
            </label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. proj1, Payments API, Auth Service"
              required
            />
          </div>
          <div>
            <label htmlFor={descId} className="mb-1 block text-xs font-medium text-fg-secondary">
              Description (optional)
            </label>
            <Input
              id={descId}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Core endpoints for Project 1"
            />
          </div>
          {err && (
            <p role="alert" className="font-mono text-xs text-danger">
              {err}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? "Creating..." : "Create Collection"}
            </Button>
          </div>
        </form>
      </Dialog>
    );
  }

  if (modal.kind === "new-folder") {
    return (
      <Dialog
        open
        onClose={onClose}
        title={`New Folder in ${modal.collectionName}`}
        icon={<FolderPlus className="h-4 w-4 text-accent" />}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void runAction(() => onCreateFolder(modal.collectionSlug, name.trim()));
          }}
          className="p-4 space-y-3"
        >
          <p className="text-xs text-fg-muted">
            Use <code className="font-mono text-fg-secondary">/</code> to create nested subfolders (e.g. <code className="font-mono">auth/oauth</code> or <code className="font-mono">v2/users</code>).
          </p>
          <div>
            <label htmlFor={nameId} className="mb-1 block text-xs font-medium text-fg-secondary">
              Folder Path
            </label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. auth or orders/webhooks"
              className="font-mono"
              required
            />
          </div>
          {err && (
            <p role="alert" className="font-mono text-xs text-danger">
              {err}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? "Creating..." : "Create Folder"}
            </Button>
          </div>
        </form>
      </Dialog>
    );
  }

  if (modal.kind === "rename-folder") {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Rename / Move Folder"
        icon={<Pencil className="h-4 w-4 text-accent" />}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void runAction(() => onRenameFolder(modal.collectionSlug, modal.oldPath, name.trim()));
          }}
          className="p-4 space-y-3"
        >
          <div>
            <label htmlFor={nameId} className="mb-1 block text-xs font-medium text-fg-secondary">
              New Folder Path
            </label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="font-mono"
              required
            />
          </div>
          {err && (
            <p role="alert" className="font-mono text-xs text-danger">
              {err}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? "Renaming..." : "Rename Folder"}
            </Button>
          </div>
        </form>
      </Dialog>
    );
  }

  if (modal.kind === "move-request") {
    const destColObj = collections.find((c) => c.slug === targetCol);
    const existingFolders = destColObj ? listAllFolderPaths(destColObj) : [];

    return (
      <Dialog
        open
        onClose={onClose}
        title={`Move "${modal.request.name}"`}
        icon={<FolderInput className="h-4 w-4 text-accent" />}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!targetCol) return;
            void runAction(() =>
              onMoveRequest(
                modal.fromCollectionSlug,
                modal.request.id,
                targetCol,
                targetFolder.trim() || null
              )
            );
          }}
          className="p-4 space-y-3"
        >
          <div>
            <label htmlFor={colId} className="mb-1 block text-xs font-medium text-fg-secondary">
              Destination Collection
            </label>
            <select
              id={colId}
              value={targetCol}
              onChange={(e) => {
                setTargetCol(e.target.value);
                setTargetFolder("");
              }}
              className="h-8 w-full rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-primary"
            >
              {collections.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={folderId} className="mb-1 block text-xs font-medium text-fg-secondary">
              Folder Path (blank = collection root)
            </label>
            <Input
              id={folderId}
              value={targetFolder}
              onChange={(e) => setTargetFolder(e.target.value)}
              placeholder="e.g. auth/oauth (leave blank for root)"
              className="font-mono"
            />
            {existingFolders.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setTargetFolder("")}
                  className="rounded-[4px] border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary hover:border-accent cursor-pointer"
                >
                  / (root)
                </button>
                {existingFolders.map((fp) => (
                  <button
                    key={fp}
                    type="button"
                    onClick={() => setTargetFolder(fp)}
                    className="rounded-[4px] border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary hover:border-accent cursor-pointer"
                  >
                    {fp}
                  </button>
                ))}
              </div>
            )}
          </div>
          {err && (
            <p role="alert" className="font-mono text-xs text-danger">
              {err}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !targetCol}>
              {busy ? "Moving..." : "Move Request"}
            </Button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={modal.title}
      icon={<Trash2 className="h-4 w-4 text-danger" />}
      maxWidthClass="max-w-md"
    >
      <div className="p-4 space-y-4">
        <p className="text-xs text-fg-secondary leading-relaxed">{modal.description}</p>
        {err && (
          <p role="alert" className="font-mono text-xs text-danger">
            {err}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void runAction(modal.onConfirm)}
          >
            {busy ? "Deleting..." : modal.confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
