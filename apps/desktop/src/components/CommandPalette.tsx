import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn";

export interface CommandItem {
  id: string;
  label: string;
  category: string;
  hint?: string;
  shortcut?: string;
  keywords?: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}

export function CommandPalette({ open, onClose, items }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.label} ${item.category} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, query]);

  const safeIdx = filtered.length === 0 ? 0 : Math.min(selectedIdx, filtered.length - 1);

  if (!open) return null;

  const execute = (item: CommandItem | undefined) => {
    if (!item) return;
    item.onSelect();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-xs pt-[12vh] px-4"
    >
      <div className="w-full max-w-xl rounded-[10px] border border-border-strong bg-surface-1 shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-border-subtle px-3.5 py-2.5">
          <Search className="h-4 w-4 text-accent shrink-0" />
          <input
            ref={inputRef}
            value={query}
            aria-label="Command palette search"
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIdx((i) => (i + 1) % filtered.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setSelectedIdx((i) => (i - 1 + filtered.length) % filtered.length);
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[safeIdx]);
              }
            }}
            placeholder="Jump to request, environment, workbench, or action..."
            className="flex-1 bg-transparent text-sm text-fg-primary placeholder:text-fg-muted focus:outline-none"
          />
          <kbd className="rounded-[4px] border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
            ESC
          </kbd>
        </div>

        <div
          role="listbox"
          aria-label="Matching commands"
          className="max-h-80 overflow-auto p-1.5"
        >
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-fg-muted">
              No matching commands for <span className="font-mono text-fg-secondary">"{query}"</span>.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === safeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => execute(item)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-[6px] px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                    isSelected
                      ? "bg-accent/18 text-fg-primary"
                      : "text-fg-secondary hover:bg-surface-2"
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="rounded-[4px] bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted shrink-0">
                      {item.category}
                    </span>
                    <span className="font-medium truncate">{item.label}</span>
                    {item.hint && (
                      <span className="font-mono text-[11px] text-fg-muted truncate">
                        {item.hint}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.shortcut && (
                      <kbd className="rounded-[4px] border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                        {item.shortcut}
                      </kbd>
                    )}
                    {isSelected && <CornerDownLeft className="h-3.5 w-3.5 text-accent" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle bg-surface-2 px-3.5 py-1.5 text-[10px] text-fg-muted">
          <span>↑↓ Navigate · ↵ Run · Esc Close</span>
          <span className="font-mono">{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
