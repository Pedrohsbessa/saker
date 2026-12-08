import { useEffect, useLayoutEffect, useRef } from "react";

type UnlistenFn = () => void;

/**
 * Race-free Tauri event listener hook.
 * Safely handles React 19 StrictMode double-mount and fast unmounts before `listen()` resolves,
 * preventing duplicate event delivery and listener leaks.
 */
export function useTauriEvent<T>(
  subscribe: (handler: (payload: T) => void) => Promise<UnlistenFn>,
  handler: (payload: T) => void
): void {
  const handlerRef = useRef(handler);
  useLayoutEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: UnlistenFn | undefined;

    void subscribe((payload) => {
      if (!cancelled) {
        handlerRef.current(payload);
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch((err) => {
        console.warn("[Kestrel useTauriEvent] listener registration failed:", err);
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [subscribe]);
}
