import { cva, type VariantProps } from "class-variance-authority";
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "../../lib/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-[6px] text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none",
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

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button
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
  GET: "text-emerald-400 bg-emerald-500/12 border-emerald-500/25",
  POST: "text-amber-400 bg-amber-500/12 border-amber-500/25",
  PUT: "text-cyan-400 bg-cyan-500/12 border-cyan-500/25",
  PATCH: "text-violet-400 bg-violet-500/12 border-violet-500/25",
  DELETE: "text-rose-400 bg-rose-500/12 border-rose-500/25",
  HEAD: "text-sky-400 bg-sky-500/12 border-sky-500/25",
  OPTIONS: "text-slate-400 bg-slate-500/12 border-slate-500/25",
  WS: "text-indigo-400 bg-indigo-500/12 border-indigo-500/25",
  SSE: "text-teal-400 bg-teal-500/12 border-teal-500/25",
  GRPC: "text-fuchsia-400 bg-fuchsia-500/12 border-fuchsia-500/25",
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
      ? "text-emerald-400 bg-emerald-500/12 border-emerald-500/30"
      : status >= 300 && status < 400
      ? "text-sky-400 bg-sky-500/12 border-sky-500/30"
      : status >= 400 && status < 500
      ? "text-amber-400 bg-amber-500/12 border-amber-500/30"
      : "text-rose-400 bg-rose-500/12 border-rose-500/30";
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

// Compound Tabs component (following react-patterns)
interface TabsCtxValue {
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
  const [internal, setInternal] = useState(defaultValue ?? "");
  const active = value ?? internal;
  const ctx = useMemo(
    () => ({
      value: active,
      onChange: (next: string) => {
        if (value === undefined) setInternal(next);
        onValueChange?.(next);
      },
    }),
    [active, value, onValueChange]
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
  return (
    <div
      role="tablist"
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
  const { value: active, onChange } = useTabs();
  const isActive = active === value;
  return (
    <button
      role="tab"
      type="button"
      aria-selected={isActive}
      onClick={() => onChange(value)}
      className={cn(
        "relative flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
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
  const { value: active } = useTabs();
  if (active !== value) return null;
  return (
    <div role="tabpanel" className={cn("flex-1 min-h-0 overflow-auto", className)}>
      {children}
    </div>
  );
};
