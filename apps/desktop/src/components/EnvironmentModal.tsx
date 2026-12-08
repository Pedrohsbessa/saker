import { Lock, Plus, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { formatIpcError } from "../lib/formatError";
import { isTauriRuntime, kestrelIpc } from "../lib/ipc";
import type { Environment, Variable, Workspace } from "../lib/types";
import { Dialog } from "./ui/Dialog";
import { Button, Input } from "./ui/primitives";

interface EnvironmentModalProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  onWorkspaceUpdated: (ws: Workspace) => void;
}

export function EnvironmentModal({
  open,
  onClose,
  workspace,
  onWorkspaceUpdated,
}: EnvironmentModalProps) {
  const [selectedName, setSelectedName] = useState<string>(
    workspace.manifest.active_environment ?? workspace.environments[0]?.name ?? ""
  );
  const [newEnvName, setNewEnvName] = useState("");
  const [draftVars, setDraftVars] = useState<Variable[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const newEnvId = useId();

  const currentEnv = workspace.environments.find((e) => e.name === selectedName) ?? null;

  useEffect(() => {
    if (!open) return;
    const initial =
      workspace.environments.find((e) => e.name === selectedName) ??
      workspace.environments.find((e) => e.name === workspace.manifest.active_environment) ??
      workspace.environments[0];
    if (initial) {
      setSelectedName(initial.name);
      setDraftVars(initial.variables.map((v) => ({ ...v })));
    } else {
      setSelectedName("");
      setDraftVars([]);
    }
    setErr(null);
    setNotice(null);
  }, [open, workspace.environments, workspace.manifest.active_environment, selectedName]);

  const selectEnv = (env: Environment) => {
    setSelectedName(env.name);
    setDraftVars(env.variables.map((v) => ({ ...v })));
    setErr(null);
    setNotice(null);
  };

  const handleCreateEnv = async () => {
    const clean = newEnvName.trim();
    if (!clean) return;
    setSaving(true);
    setErr(null);
    try {
      const env: Environment = {
        version: 1,
        name: clean,
        color: "#10B981",
        variables: [{ key: "base_url", value: "http://127.0.0.1:4010", enabled: true, secret: false }],
      };
      const ws = isTauriRuntime()
        ? await kestrelIpc.saveEnvironment(env)
        : {
            ...workspace,
            environments: [...workspace.environments.filter((e) => e.name !== clean), env],
          };
      onWorkspaceUpdated(ws);
      setSelectedName(clean);
      setDraftVars(env.variables);
      setNewEnvName("");
      setNotice(`Created environment "${clean}"`);
    } catch (e) {
      setErr(formatIpcError(e));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVars = async () => {
    if (!currentEnv) return;
    setSaving(true);
    setErr(null);
    try {
      const updated: Environment = {
        ...currentEnv,
        variables: draftVars.filter((v) => v.key.trim().length > 0),
      };
      const ws = isTauriRuntime()
        ? await kestrelIpc.saveEnvironment(updated)
        : {
            ...workspace,
            environments: workspace.environments.map((e) =>
              e.name === updated.name ? updated : e
            ),
          };
      onWorkspaceUpdated(ws);
      setNotice(`Saved environments/${updated.name}.toml`);
    } catch (e) {
      setErr(formatIpcError(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEnv = async (envName: string) => {
    setSaving(true);
    setErr(null);
    try {
      const ws = isTauriRuntime()
        ? await kestrelIpc.deleteEnvironment(envName)
        : {
            ...workspace,
            environments: workspace.environments.filter((e) => e.name !== envName),
          };
      onWorkspaceUpdated(ws);
      const next = ws.environments[0];
      setSelectedName(next?.name ?? "");
      setDraftVars(next ? next.variables.map((v) => ({ ...v })) : []);
      setNotice(`Deleted environment "${envName}"`);
    } catch (e) {
      setErr(formatIpcError(e));
    } finally {
      setSaving(false);
    }
  };

  const addVarRow = () => {
    setDraftVars((prev) => [...prev, { key: "", value: "", enabled: true, secret: false }]);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Environments & Variables"
      icon={<SlidersHorizontal className="h-4 w-4 text-accent" />}
      maxWidthClass="max-w-3xl"
    >
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] divide-y md:divide-y-0 md:divide-x divide-border-subtle min-h-[360px] max-h-[70vh]">
        {/* Left: Environment List */}
        <div className="p-3 space-y-3 bg-surface-2/40 flex flex-col">
          <div className="space-y-1 flex-1 overflow-auto">
            {workspace.environments.length === 0 ? (
              <p className="text-xs text-fg-muted p-2">No environments yet.</p>
            ) : (
              workspace.environments.map((env) => (
                <div
                  key={env.name}
                  className={`flex items-center justify-between rounded-[6px] px-2 py-1.5 text-xs ${
                    env.name === selectedName
                      ? "bg-surface-3 text-fg-primary font-medium"
                      : "text-fg-secondary hover:bg-surface-2"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectEnv(env)}
                    className="flex-1 text-left truncate cursor-pointer"
                  >
                    {env.name}
                    <span className="ml-1.5 font-mono text-[10px] text-fg-muted">
                      ({env.variables.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete environment ${env.name}`}
                    onClick={() => void handleDeleteEnv(env.name)}
                    className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="space-y-1.5 border-t border-border-subtle pt-2.5">
            <label htmlFor={newEnvId} className="block text-[11px] font-medium text-fg-muted">
              New Environment
            </label>
            <div className="flex gap-1.5">
              <Input
                id={newEnvId}
                value={newEnvName}
                onChange={(e) => setNewEnvName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateEnv();
                }}
                placeholder="staging"
                className="h-7 font-mono text-xs"
              />
              <Button
                size="xs"
                variant="primary"
                disabled={saving || !newEnvName.trim()}
                onClick={() => void handleCreateEnv()}
                aria-label="Create environment"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>

        {/* Right: Variables Editor */}
        <div className="p-4 flex flex-col gap-3 min-h-0">
          {!currentEnv ? (
            <div className="flex-1 flex items-center justify-center text-xs text-fg-muted">
              Create or select an environment to edit its variables.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-xs font-semibold text-fg-primary">
                    Env: <span className="font-mono text-accent">{currentEnv.name}</span>
                  </h3>
                  <p className="mt-0.5 text-[11px] text-fg-muted leading-relaxed">
                    Use <code className="font-mono">{"{{variable_name}}"}</code> in URLs, headers, and bodies. Secret-marked keys stay empty in Git and resolve from <code className="font-mono">.kestrel.vault</code>.
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={addVarRow}>
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Add Variable
                </Button>
              </div>

              <div className="flex-1 overflow-auto rounded-[8px] border border-border-subtle divide-y divide-border-subtle">
                {draftVars.length === 0 ? (
                  <p className="p-4 text-center text-xs text-fg-muted">
                    No variables in this environment yet.
                  </p>
                ) : (
                  draftVars.map((v, idx) => (
                    <div
                      key={`${selectedName}-${idx}`}
                      className="grid grid-cols-[28px_1fr_1fr_76px_28px] items-center gap-1.5 p-2 bg-surface-1"
                    >
                      <input
                        type="checkbox"
                        checked={v.enabled}
                        aria-label={`Enable variable ${v.key || idx + 1}`}
                        onChange={(e) =>
                          setDraftVars((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, enabled: e.target.checked } : item
                            )
                          )
                        }
                        className="h-4 w-4 accent-amber-500 cursor-pointer"
                      />
                      <Input
                        value={v.key}
                        aria-label={`Variable key ${idx + 1}`}
                        onChange={(e) =>
                          setDraftVars((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, key: e.target.value } : item
                            )
                          )
                        }
                        placeholder="base_url"
                        className="h-7 font-mono text-xs"
                      />
                      <Input
                        value={v.secret ? "" : v.value}
                        disabled={v.secret}
                        aria-label={`Variable value ${v.key || idx + 1}`}
                        onChange={(e) =>
                          setDraftVars((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, value: e.target.value } : item
                            )
                          )
                        }
                        placeholder={v.secret ? "Stored in .kestrel.vault" : "https://api.example.com"}
                        className="h-7 font-mono text-xs"
                      />
                      <label className="flex items-center gap-1 text-[11px] text-fg-secondary cursor-pointer">
                        <input
                          type="checkbox"
                          checked={v.secret}
                          onChange={(e) =>
                            setDraftVars((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      secret: e.target.checked,
                                      value: e.target.checked ? "" : item.value,
                                    }
                                  : item
                              )
                            )
                          }
                          className="h-3.5 w-3.5 accent-amber-500"
                        />
                        <Lock className="h-3 w-3 text-fg-muted" aria-hidden="true" />
                        Vault
                      </label>
                      <button
                        type="button"
                        aria-label={`Remove variable ${v.key || idx + 1}`}
                        onClick={() => setDraftVars((prev) => prev.filter((_, i) => i !== idx))}
                        className="flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:text-danger cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {err && (
                <p role="alert" className="font-mono text-xs text-danger">
                  {err}
                </p>
              )}
              {notice && (
                <p role="status" className="text-xs text-success">
                  {notice}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose}>
                  Close
                </Button>
                <Button
                  variant="primary"
                  disabled={saving}
                  onClick={() => void handleSaveVars()}
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  {saving ? "Saving..." : "Save Environment"}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
