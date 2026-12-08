import { Plus, Trash2 } from "lucide-react";
import type { KeyValue } from "../lib/types";
import { Button, Input } from "./ui/primitives";

interface KeyValueEditorProps {
  items: KeyValue[];
  onChange: (next: KeyValue[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel?: string;
}

export function KeyValueEditor({
  items,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  addLabel = "Add Row",
}: KeyValueEditorProps) {
  const update = (idx: number, patch: Partial<KeyValue>) => {
    const next = items.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    onChange(next);
  };

  const remove = (idx: number) => {
    onChange(items.filter((_, i) => i !== idx));
  };

  const addRow = () => {
    onChange([...items, { key: "", value: "", enabled: true }]);
  };

  return (
    <div className="p-3 space-y-2">
      <div className="rounded-[8px] border border-border-subtle overflow-hidden">
        <div className="grid grid-cols-[28px_1fr_1fr_32px] bg-surface-2 px-2 py-1.5 text-[11px] font-medium text-fg-muted border-b border-border-subtle">
          <span />
          <span>{keyPlaceholder}</span>
          <span>{valuePlaceholder}</span>
          <span />
        </div>
        {items.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-fg-muted">
            No entries configured yet.
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {items.map((item, idx) => (
              <div
                key={idx}
                className="grid grid-cols-[28px_1fr_1fr_32px] items-center gap-1.5 px-2 py-1.5 bg-surface-1"
              >
                <input
                  type="checkbox"
                  checked={item.enabled}
                  onChange={(e) => update(idx, { enabled: e.target.checked })}
                  aria-label="Enable row"
                  className="h-3.5 w-3.5 accent-amber-500 cursor-pointer justify-self-center"
                />
                <Input
                  value={item.key}
                  onChange={(e) => update(idx, { key: e.target.value })}
                  placeholder={keyPlaceholder}
                  className="h-7 font-mono text-xs"
                />
                <Input
                  value={item.value}
                  onChange={(e) => update(idx, { value: e.target.value })}
                  placeholder={valuePlaceholder}
                  className="h-7 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => remove(idx)}
                  aria-label="Remove row"
                  className="flex h-7 w-7 items-center justify-center rounded-[5px] text-fg-muted hover:bg-danger/15 hover:text-danger transition-colors cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <Button variant="ghost" size="xs" onClick={addRow}>
        <Plus className="h-3.5 w-3.5" />
        {addLabel}
      </Button>
    </div>
  );
}
