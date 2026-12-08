import { FolderOpen, Lock, Plus, ShieldCheck, Trash2, Unlock, Upload } from "lucide-react";
import { useId, useState } from "react";
import { formatIpcError } from "../lib/formatError";
import { kestrelIpc } from "../lib/ipc";
import type { VaultStatusDto, Workspace } from "../lib/types";
import { Dialog } from "./ui/Dialog";
import { Button, Input } from "./ui/primitives";

export function VaultModal({
  open,
  onClose,
  vaultStatus,
  onVaultUpdated,
}: {
  open: boolean;
  onClose: () => void;
  vaultStatus: VaultStatusDto;
  onVaultUpdated: (next: VaultStatusDto) => void;
}) {
  const [passphrase, setPassphrase] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const passId = useId();
  const keyId = useId();
  const valId = useId();

  const unlock = async () => {
    setErr(null);
    try {
      const st = await kestrelIpc.vaultUnlock(passphrase);
      setPassphrase("");
      onVaultUpdated(st);
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const lock = async () => {
    setErr(null);
    try {
      const st = await kestrelIpc.vaultLock();
      onVaultUpdated(st);
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const addSecret = async () => {
    if (!newKey.trim()) return;
    setErr(null);
    try {
      const keys = await kestrelIpc.vaultSetSecret(newKey.trim(), newVal);
      setNewKey("");
      setNewVal("");
      onVaultUpdated({ ...vaultStatus, keys });
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const deleteSecret = async (key: string) => {
    setErr(null);
    try {
      const keys = await kestrelIpc.vaultDeleteSecret(key);
      onVaultUpdated({ ...vaultStatus, keys });
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Local Encrypted Secrets Vault"
      icon={<ShieldCheck className="h-4 w-4 text-accent" />}
      maxWidthClass="max-w-lg"
    >
      <div className="p-4 space-y-4">
        <p className="text-xs text-fg-muted leading-relaxed">
          Secrets are encrypted locally with{" "}
          <code className="font-mono text-fg-secondary">AES-256-GCM + Argon2id</code> inside{" "}
          <code className="font-mono text-fg-secondary">.kestrel.vault</code> (gitignored) and
          automatically redacted from history and logs.
        </p>

        {!vaultStatus.unlocked ? (
          <div className="space-y-1.5">
            <label htmlFor={passId} className="block text-xs font-medium text-fg-secondary">
              {vaultStatus.exists ? "Master Passphrase" : "Create Master Passphrase"}
            </label>
            <div className="flex gap-2">
              <Input
                id={passId}
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void unlock();
                }}
                placeholder={
                  vaultStatus.exists
                    ? "Enter master passphrase to unlock vault"
                    : "Create master passphrase for new vault"
                }
              />
              <Button variant="primary" size="md" onClick={() => void unlock()}>
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                Unlock
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-[6px] border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
              <span>Vault unlocked ({vaultStatus.keys.length} secrets)</span>
              <Button size="xs" variant="ghost" onClick={() => void lock()}>
                <Lock className="h-3 w-3" aria-hidden="true" />
                Lock
              </Button>
            </div>

            <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <Input
                id={keyId}
                aria-label="Secret key name"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder="Secret key (e.g. api_token)"
                className="font-mono"
              />
              <Input
                id={valId}
                aria-label="Secret value"
                type="password"
                value={newVal}
                onChange={(e) => setNewVal(e.target.value)}
                placeholder="Secret value"
              />
              <Button variant="primary" size="md" onClick={() => void addSecret()}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Store
              </Button>
            </div>

            <div className="rounded-[8px] border border-border-subtle divide-y divide-border-subtle max-h-48 overflow-auto">
              {vaultStatus.keys.length === 0 ? (
                <p className="p-3 text-xs text-fg-muted">No secrets stored yet.</p>
              ) : (
                vaultStatus.keys.map((k) => (
                  <div
                    key={k}
                    className="flex items-center justify-between px-3 py-2 font-mono text-xs"
                  >
                    <span className="text-fg-primary">{`{{${k}}}`}</span>
                    <button
                      type="button"
                      aria-label={`Delete secret ${k}`}
                      onClick={() => void deleteSecret(k)}
                      className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {err && (
          <p role="alert" className="font-mono text-xs text-danger">
            {err}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function ImportModal({
  open,
  onClose,
  onImported,
  defaultTargetCollection = "imported",
}: {
  open: boolean;
  onClose: () => void;
  onImported: (ws: Workspace) => void;
  defaultTargetCollection?: string;
}) {
  const [format, setFormat] = useState<"postman" | "openapi" | "curl" | "postman_env">("postman");
  const [rawContent, setRawContent] = useState("");
  const [targetCol, setTargetCol] = useState(defaultTargetCollection);
  const [err, setErr] = useState<string | null>(null);
  const contentId = useId();
  const targetId = useId();

  const submit = async () => {
    setErr(null);
    try {
      const ws = await kestrelIpc.importPayload({
        format,
        raw_content: rawContent,
        target_collection: targetCol.trim() || "imported",
      });
      onImported(ws);
      setRawContent("");
      onClose();
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  const pickAndImportFile = async () => {
    setErr(null);
    try {
      const filters =
        format === "openapi"
          ? [{ name: "OpenAPI (YAML / JSON)", extensions: ["yaml", "yml", "json"] }]
          : [{ name: "JSON / Text", extensions: ["json", "txt"] }];
      const filePath = await kestrelIpc.pickFile("Select File to Import", filters);
      if (!filePath) return;
      const ws = await kestrelIpc.importFile({
        format,
        file_path: filePath,
        target_collection: targetCol.trim() || "imported",
      });
      onImported(ws);
      onClose();
    } catch (e) {
      setErr(formatIpcError(e));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Import into Git-Friendly Kestrel Workspace"
      icon={<Upload className="h-4 w-4 text-accent" />}
      maxWidthClass="max-w-xl"
    >
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["postman", "Postman Collection v2.1"],
              ["postman_env", "Postman Environment"],
              ["openapi", "OpenAPI 3.x (JSON/YAML)"],
              ["curl", "cURL Command"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="xs"
              variant={format === id ? "primary" : "secondary"}
              onClick={() => setFormat(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        {format === "curl" && (
          <div>
            <label htmlFor={targetId} className="mb-1 block text-[11px] font-medium text-fg-secondary">
              Target Collection Slug
            </label>
            <Input
              id={targetId}
              value={targetCol}
              onChange={(e) => setTargetCol(e.target.value)}
              placeholder="imported"
              className="font-mono h-7"
            />
          </div>
        )}

        <div>
          <label htmlFor={contentId} className="sr-only">
            Raw import content
          </label>
          <textarea
            id={contentId}
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder="Paste Postman Collection JSON, OpenAPI YAML/JSON, or a cURL command..."
            className="w-full rounded-[8px] border border-border-subtle bg-surface-2 p-3 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus-visible:outline-none focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent/40"
          />
        </div>

        {err && (
          <p role="alert" className="font-mono text-xs text-danger">
            {err}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <Button variant="secondary" onClick={() => void pickAndImportFile()}>
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Choose File...
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!rawContent.trim()} onClick={() => void submit()}>
              Import Text
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
