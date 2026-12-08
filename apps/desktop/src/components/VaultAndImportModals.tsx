import { FolderOpen, Lock, Plus, ShieldCheck, Trash2, Unlock, Upload, X } from "lucide-react";
import { useState } from "react";
import { kestrelIpc } from "../lib/ipc";
import type { VaultStatusDto, Workspace } from "../lib/types";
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

  if (!open) return null;

  const unlock = async () => {
    setErr(null);
    try {
      const st = await kestrelIpc.vaultUnlock(passphrase);
      setPassphrase("");
      onVaultUpdated(st);
    } catch (e) {
      setErr(String(e));
    }
  };

  const lock = async () => {
    const st = await kestrelIpc.vaultLock();
    onVaultUpdated(st);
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
      setErr(String(e));
    }
  };

  const deleteSecret = async (key: string) => {
    const keys = await kestrelIpc.vaultDeleteSecret(key);
    onVaultUpdated({ ...vaultStatus, keys });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-[10px] border border-border-strong bg-surface-1 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent" />
            <h3 className="font-display text-sm font-semibold text-fg-primary">
              Local Encrypted Secrets Vault
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-fg-muted hover:text-fg-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-xs text-fg-muted leading-relaxed">
            Secrets are encrypted locally with <code className="font-mono text-fg-secondary">AES-256-GCM + Argon2id</code> inside{" "}
            <code className="font-mono text-fg-secondary">.kestrel.vault</code> (gitignored) and automatically redacted from history and logs.
          </p>

          {!vaultStatus.unlocked ? (
            <div className="flex gap-2">
              <Input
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
                <Unlock className="h-3.5 w-3.5" />
                Unlock
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-[6px] border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
                <span>Vault unlocked ({vaultStatus.keys.length} secrets)</span>
                <Button size="xs" variant="ghost" onClick={() => void lock()}>
                  <Lock className="h-3 w-3" />
                  Lock
                </Button>
              </div>

              <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <Input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="Secret key (e.g. api_token)"
                  className="font-mono"
                />
                <Input
                  type="password"
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  placeholder="Secret value"
                />
                <Button variant="primary" size="md" onClick={() => void addSecret()}>
                  <Plus className="h-3.5 w-3.5" />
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
                        onClick={() => void deleteSecret(k)}
                        className="text-fg-muted hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {err && <p className="font-mono text-xs text-danger">{err}</p>}
        </div>
      </div>
    </div>
  );
}

export function ImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (ws: Workspace) => void;
}) {
  const [format, setFormat] = useState<"postman" | "openapi" | "curl" | "postman_env">("postman");
  const [rawContent, setRawContent] = useState("");
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  const submit = async () => {
    setErr(null);
    try {
      const ws = await kestrelIpc.importPayload({
        format,
        raw_content: rawContent,
        target_collection: "imported",
      });
      onImported(ws);
      setRawContent("");
      onClose();
    } catch (e) {
      setErr(String(e));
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
        target_collection: "imported",
      });
      onImported(ws);
      onClose();
    } catch (e) {
      const msg =
        typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : String(e);
      setErr(msg);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-xl rounded-[10px] border border-border-strong bg-surface-1 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-accent" />
            <h3 className="font-display text-sm font-semibold text-fg-primary">
              Import into Git-Friendly Kestrel Workspace
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-fg-muted hover:text-fg-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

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
          <textarea
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder="Paste Postman Collection JSON, OpenAPI YAML/JSON, or a cURL command..."
            className="w-full rounded-[8px] border border-border-subtle bg-surface-2 p-3 font-mono text-xs text-fg-primary focus:outline-none focus:border-accent"
          />
          {err && <p className="font-mono text-xs text-danger">{err}</p>}
          <div className="flex items-center justify-between gap-2">
            <Button variant="secondary" onClick={() => void pickAndImportFile()}>
              <FolderOpen className="h-3.5 w-3.5" />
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
      </div>
    </div>
  );
}
