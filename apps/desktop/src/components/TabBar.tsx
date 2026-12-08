import { Plus, X } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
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
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;

    const target = tabs[nextIdx];
    if (target) {
      onActivate(target.tabId);
      tabRefs.current.get(target.tabId)?.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Open request tabs"
      className="flex h-9 items-center gap-0.5 border-b border-border-subtle bg-surface-1 px-2 overflow-x-auto shrink-0"
    >
      {tabs.map((tab, idx) => {
        const active = tab.tabId === activeTabId;
        const method = tab.request.http?.method ?? tab.request.protocol.toUpperCase();
        return (
          <div
            key={tab.tabId}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.tabId);
              }
            }}
            className={cn(
              "group relative flex h-7 max-w-[230px] items-center rounded-[6px] border text-xs transition-colors select-none shrink-0",
              active
                ? "border-border-strong bg-surface-2 text-fg-primary font-medium"
                : "border-transparent text-fg-secondary hover:bg-surface-2/60 hover:text-fg-primary"
            )}
          >
            <button
              ref={(el) => {
                if (el) tabRefs.current.set(tab.tabId, el);
                else tabRefs.current.delete(tab.tabId);
              }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onActivate(tab.tabId)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-l-[5px] pl-2 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent cursor-pointer"
            >
              <MethodBadge method={method} className="px-1 py-0 text-[9px] shrink-0" />
              <span className="truncate">{tab.request.name}</span>
              {tab.dirty && (
                <span
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                  className="h-1.5 w-1.5 rounded-full bg-accent shrink-0"
                />
              )}
            </button>
            <button
              type="button"
              aria-label={`Close tab ${tab.request.name}`}
              onClick={() => onClose(tab.tabId)}
              className="flex h-6 w-6 mr-0.5 items-center justify-center rounded-[4px] text-fg-muted opacity-70 hover:bg-surface-3 hover:text-fg-primary hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer shrink-0"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onNewTab}
        title="New Request Tab (⌘T)"
        aria-label="New Request Tab"
        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-fg-muted hover:bg-surface-2 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors cursor-pointer shrink-0"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
