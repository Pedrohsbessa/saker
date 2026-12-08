import { Plus, X } from "lucide-react";
import { cn } from "../lib/cn";
import type { RequestTab } from "../lib/tabsReducer";
import { MethodBadge } from "./ui/primitives";

interface TabBarProps {
  tabs: RequestTab[];
  activeTabId: string;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onNewTab: () => void;
}

export function TabBar({
  tabs,
  activeTabId,
  onActivate,
  onClose,
  onNewTab,
}: TabBarProps) {
  return (
    <div
      role="tablist"
      aria-label="Open request tabs"
      className="flex h-9 items-center gap-0.5 border-b border-border-subtle bg-surface-1 px-2 overflow-x-auto shrink-0"
    >
      {tabs.map((tab) => {
        const active = tab.tabId === activeTabId;
        const method = tab.request.http?.method ?? tab.request.protocol.toUpperCase();
        return (
          <div
            key={tab.tabId}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onActivate(tab.tabId)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.tabId);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onActivate(tab.tabId);
              }
            }}
            className={cn(
              "group relative flex h-7 max-w-[220px] items-center gap-1.5 rounded-[6px] border px-2 text-xs transition-colors cursor-pointer select-none shrink-0",
              active
                ? "border-border-strong bg-surface-2 text-fg-primary font-medium"
                : "border-transparent text-fg-secondary hover:bg-surface-2/60 hover:text-fg-primary"
            )}
          >
            <MethodBadge method={method} className="px-1 py-0 text-[9px]" />
            <span className="truncate">{tab.request.name}</span>
            {tab.dirty && (
              <span
                title="Unsaved changes"
                aria-label="Unsaved changes"
                className="h-1.5 w-1.5 rounded-full bg-accent shrink-0"
              />
            )}
            <button
              type="button"
              aria-label={`Close tab ${tab.request.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.tabId);
              }}
              className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-fg-muted opacity-60 hover:bg-surface-3 hover:text-fg-primary hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onNewTab}
        title="New Request Tab (⌘T)"
        aria-label="New Request Tab"
        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-fg-muted hover:bg-surface-2 hover:text-fg-primary transition-colors cursor-pointer shrink-0"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
