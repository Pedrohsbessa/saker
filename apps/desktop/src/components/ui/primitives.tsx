import { cva, type VariantProps } from "class-variance-authority";
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../../lib/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-[6px] text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none",
  {
    variants: {
      variant: {
        primary: "bg-accent text-accent-fg hover:bg-accent-hover font-semibold",
        secondary:
          "bg-surface-2 text-fg-primary border border-border-subtle hover:bg-surface-3 hover:border-border-strong",
        ghost: "text-fg-secondary hover:bg-surface-2 hover:text-fg-primary",
        danger: "bg-danger/15 text-danger border border-danger/30 hover:bg-danger/25",
        success: "bg-success/15 text-success border border-success/30 hover:bg-success/25",
      },
      size: {
        xs: "h-6 px-2 text-[11px]",
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3 text-xs",
        icon: "h-7 w-7 p-0",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "sm",
    },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-8 w-full rounded-[6px] border border-border-subtle bg-surface-2 px-2.5 text-xs text-fg-primary placeholder:text-fg-muted focus-visible:outline-none focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent/40 transition-colors",
        className
      )}
      {...props}
    />
  );
}

const METHOD_COLORS: Record<string, string> = {
  GET: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/12 border-emerald-600/30 dark:border-emerald-500/25",
  POST: "text-amber-800 dark:text-amber-400 bg-amber-500/12 border-amber-600/30 dark:border-amber-500/25",
  PUT: "text-cyan-800 dark:text-cyan-400 bg-cyan-500/12 border-cyan-600/30 dark:border-cyan-500/25",
  PATCH: "text-violet-700 dark:text-violet-400 bg-violet-500/12 border-violet-600/30 dark:border-violet-500/25",
  DELETE: "text-rose-700 dark:text-rose-400 bg-rose-500/12 border-rose-600/30 dark:border-rose-500/25",
  HEAD: "text-sky-700 dark:text-sky-400 bg-sky-500/12 border-sky-600/30 dark:border-sky-500/25",
  OPTIONS: "text-slate-700 dark:text-slate-300 bg-slate-500/12 border-slate-600/30 dark:border-slate-500/25",
  TRACE: "text-slate-700 dark:text-slate-300 bg-slate-500/12 border-slate-600/30 dark:border-slate-500/25",
  WS: "text-indigo-700 dark:text-indigo-400 bg-indigo-500/12 border-indigo-600/30 dark:border-indigo-500/25",
  SSE: "text-teal-700 dark:text-teal-400 bg-teal-500/12 border-teal-600/30 dark:border-teal-500/25",
  GRPC: "text-fuchsia-700 dark:text-fuchsia-400 bg-fuchsia-500/12 border-fuchsia-600/30 dark:border-fuchsia-500/25",
};

export function MethodBadge({
  method,
  className,
}: {
  method: string;
  className?: string;
}) {
  const upper = method.toUpperCase();
  const palette =
    METHOD_COLORS[upper] ?? "text-fg-secondary bg-surface-3 border-border-subtle";
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide uppercase tabular-nums",
        palette,
        className
      )}
    >
      {upper}
    </span>
  );
}

export function StatusBadge({ status }: { status: number }) {
  const style =
    status >= 200 && status < 300
      ? "text-emerald-700 dark:text-emerald-400 bg-emerald-500/12 border-emerald-600/30 dark:border-emerald-500/30"
      : status >= 300 && status < 400
      ? "text-sky-700 dark:text-sky-400 bg-sky-500/12 border-sky-600/30 dark:border-sky-500/30"
      : status >= 400 && status < 500
      ? "text-amber-800 dark:text-amber-400 bg-amber-500/12 border-amber-600/30 dark:border-amber-500/30"
      : "text-rose-700 dark:text-rose-400 bg-rose-500/12 border-rose-600/30 dark:border-rose-500/30";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
        style
      )}
    >
      {status}
    </span>
  );
}

// Accessible Compound Tabs component with ARIA IDs and keyboard arrow navigation
interface TabsCtxValue {
  baseId: string;
  value: string;
  onChange: (next: string) => void;
}

const TabsContext = createContext<TabsCtxValue | null>(null);

function useTabs() {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error("Tabs.* must be rendered inside <Tabs>");
  return ctx;
}

export function Tabs({
  value,
  defaultValue,
  onValueChange,
  children,
  className,
}: {
  value?: string;
  defaultValue?: string;
  onValueChange?: (v: string) => void;
  children: ReactNode;
  className?: string;
}) {
  const baseId = useId();
  const [internal, setInternal] = useState(defaultValue ?? "");
  const active = value ?? internal;
  const ctx = useMemo(
    () => ({
      baseId,
      value: active,
      onChange: (next: string) => {
        if (value === undefined) setInternal(next);
        onValueChange?.(next);
      },
    }),
    [baseId, active, value, onValueChange]
  );
  return (
    <TabsContext.Provider value={ctx}>
      <div className={cn("flex flex-col min-h-0", className)}>{children}</div>
    </TabsContext.Provider>
  );
}

Tabs.List = function TabsList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const tabs = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []
    );
    if (tabs.length === 0) return;
    const idx = tabs.findIndex((el) => el === document.activeElement);
    if (idx === -1) return;
    e.preventDefault();
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    tabs[nextIdx].focus();
    tabs[nextIdx].click();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      onKeyDown={handleKeyDown}
      className={cn(
        "flex items-center gap-0.5 border-b border-border-subtle px-2 shrink-0 overflow-x-auto",
        className
      )}
    >
      {children}
    </div>
  );
};

Tabs.Trigger = function TabsTrigger({
  value,
  children,
  badge,
}: {
  value: string;
  children: ReactNode;
  badge?: string | number;
}) {
  const { baseId, value: active, onChange } = useTabs();
  const isActive = active === value;
  return (
    <button
      id={`${baseId}-tab-${value}`}
      role="tab"
      type="button"
      tabIndex={isActive ? 0 : -1}
      aria-selected={isActive}
      aria-controls={`${baseId}-panel-${value}`}
      onClick={() => onChange(value)}
      className={cn(
        "relative flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
        isActive
          ? "text-fg-primary after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:bg-accent"
          : "text-fg-muted hover:text-fg-secondary"
      )}
    >
      {children}
      {badge !== undefined && badge !== 0 && (
        <span className="rounded-[4px] bg-surface-3 px-1.5 py-0.2 font-mono text-[10px] text-fg-secondary tabular-nums">
          {badge}
        </span>
      )}
    </button>
  );
};

Tabs.Content = function TabsContent({
  value,
  children,
  className,
}: {
  value: string;
  children: ReactNode;
  className?: string;
}) {
  const { baseId, value: active } = useTabs();
  if (active !== value) return null;
  return (
    <div
      id={`${baseId}-panel-${value}`}
      role="tabpanel"
      aria-labelledby={`${baseId}-tab-${value}`}
      className={cn("flex-1 min-h-0 overflow-auto", className)}
    >
      {children}
    </div>
  );
};
