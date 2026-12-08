import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "../lib/cn";
import {
  buildVariableCompletions,
  interpolatePreview,
  type VariableSuggestion,
} from "../lib/variableSuggestions";

interface VariableUrlInputProps {
  value: string;
  onChange: (next: string) => void;
  variables: Map<string, VariableSuggestion>;
  placeholder?: string;
  onSubmit?: () => void;
  ariaLabel?: string;
}

export function VariableUrlInput({
  value,
  onChange,
  variables,
  placeholder,
  onSubmit,
  ariaLabel = "Request URL",
}: VariableUrlInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const blurTimerRef = useRef<number | null>(null);
  const listboxId = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [cursorPos, setCursorPos] = useState(0);
  const [highlightIdx, setHighlightIdx] = useState(0);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  const activeMatch = useMemo(() => {
    const before = value.slice(0, cursorPos);
    const match = before.match(/\{\{([\w$.:-]*)$/);
    if (!match) return null;
    const prefix = match[1] ?? "";
    const start = cursorPos - match[0].length;
    const after = value.slice(cursorPos, cursorPos + 2);
    const hasClosing = after === "}}";
    return {
      start,
      prefix,
      items: buildVariableCompletions(prefix, hasClosing, variables).slice(0, 8),
    };
  }, [value, cursorPos, variables]);

  const preview = useMemo(() => interpolatePreview(value, variables), [value, variables]);
  const showDropdown = focused && !dismissed && activeMatch !== null && activeMatch.items.length > 0;

  const applySuggestion = (applyText: string) => {
    if (!activeMatch) return;
    const before = value.slice(0, activeMatch.start + 2);
    const after = value.slice(cursorPos);
    const next = `${before}${applyText}${after}`;
    onChange(next);
    const nextPos = before.length + applyText.length;
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  return (
    <div className="relative flex-1 min-w-0">
      <input
        ref={inputRef}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls={showDropdown ? listboxId : undefined}
        value={value}
        aria-label={ariaLabel}
        onFocus={(e) => {
          if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
          setFocused(true);
          setDismissed(false);
          setCursorPos(e.target.selectionStart ?? value.length);
        }}
        onBlur={() => {
          blurTimerRef.current = window.setTimeout(() => setFocused(false), 120);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setDismissed(false);
          setCursorPos(e.target.selectionStart ?? e.target.value.length);
          setHighlightIdx(0);
        }}
        onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? value.length)}
        onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? value.length)}
        onKeyDown={(e) => {
          if (showDropdown && activeMatch) {
            if (e.key === "Escape") {
              e.preventDefault();
              setDismissed(true);
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHighlightIdx((i) => (i + 1) % activeMatch.items.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setHighlightIdx((i) => (i - 1 + activeMatch.items.length) % activeMatch.items.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              applySuggestion(activeMatch.items[highlightIdx]?.apply ?? activeMatch.items[0].apply);
              return;
            }
          }
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            onSubmit?.();
          }
        }}
        placeholder={placeholder}
        className="h-8 w-full bg-transparent px-2 font-mono text-xs text-fg-primary placeholder:text-fg-muted focus:outline-none"
      />

      {showDropdown && activeMatch && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Variable suggestions"
          className="absolute left-0 right-0 top-9 z-40 rounded-[8px] border border-border-strong bg-surface-2 p-1 shadow-xl max-h-56 overflow-auto"
        >
          {activeMatch.items.map((item, idx) => (
            <button
              key={item.label}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={idx === highlightIdx}
              onMouseDown={(e) => {
                e.preventDefault();
                applySuggestion(item.apply);
              }}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-[5px] px-2.5 py-1.5 text-left font-mono text-xs cursor-pointer",
                idx === highlightIdx
                  ? "bg-accent/20 text-fg-primary"
                  : "text-fg-secondary hover:bg-surface-3"
              )}
            >
              <span className="font-semibold text-accent">{`{{${item.label}}}`}</span>
              <span className="truncate text-[11px] text-fg-muted">{item.detail}</span>
            </button>
          ))}
        </div>
      )}

      {focused && !showDropdown && preview.tokens.length > 0 && (
        <div className="absolute left-0 right-0 top-9 z-30 rounded-[7px] border border-border-subtle bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] shadow-md flex items-center justify-between gap-2">
          <span className="truncate text-fg-secondary">
            <span className="text-fg-muted mr-1.5">Resolved:</span>
            {preview.resolvedText}
          </span>
          {preview.hasUnresolved && (
            <span className="shrink-0 rounded-[4px] bg-danger/15 px-1.5 py-0.5 text-[10px] text-danger">
              unresolved var
            </span>
          )}
        </div>
      )}
    </div>
  );
}
