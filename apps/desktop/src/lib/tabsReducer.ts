import type { ExecutionOutcome, SavedRequest } from "./types";

export interface RequestTab {
  tabId: string;
  collectionSlug: string;
  request: SavedRequest;
  dirty: boolean;
  lastOutcome: ExecutionOutcome | null;
  previousBodies: string[];
}

export interface TabsState {
  tabs: RequestTab[];
  activeTabId: string;
}

export type TabsAction =
  | { type: "OPEN_REQUEST"; collectionSlug: string; request: SavedRequest }
  | { type: "NEW_TAB"; collectionSlug: string }
  | { type: "ACTIVATE_TAB"; tabId: string }
  | { type: "CLOSE_TAB"; tabId: string }
  | { type: "UPDATE_REQUEST"; tabId: string; request: SavedRequest }
  | { type: "MARK_SAVED"; tabId: string }
  | { type: "RECORD_OUTCOME"; tabId: string; outcome: ExecutionOutcome }
  | { type: "RESET_TO_REQUEST"; collectionSlug: string; request: SavedRequest };

let tabSeq = 1;
function nextTabId(): string {
  tabSeq += 1;
  return `tab-${Date.now()}-${tabSeq}`;
}

export function createBlankRequest(): SavedRequest {
  return {
    version: 1,
    id:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: "Untitled Request",
    protocol: "http",
    tags: [],
    sort_order: 99,
    http: {
      method: "GET",
      url: "{{base_url}}/api/health",
      query: [],
      headers: [],
      auth: { type: "none" },
      body: { type: "none" },
      settings: {
        timeout_ms: 30000,
        follow_redirects: true,
        max_redirects: 10,
        verify_tls: true,
        store_cookies: true,
      },
    },
    assertions: [],
    scripts: {},
  };
}

export function createInitialTabsState(
  collectionSlug: string,
  initialRequest: SavedRequest
): TabsState {
  const tabId = nextTabId();
  return {
    tabs: [
      {
        tabId,
        collectionSlug,
        request: initialRequest,
        dirty: false,
        lastOutcome: null,
        previousBodies: [],
      },
    ],
    activeTabId: tabId,
  };
}

export function tabsReducer(state: TabsState, action: TabsAction): TabsState {
  switch (action.type) {
    case "OPEN_REQUEST": {
      const existing = state.tabs.find((t) => t.request.id === action.request.id);
      if (existing) {
        return { ...state, activeTabId: existing.tabId };
      }
      const tabId = nextTabId();
      return {
        tabs: [
          ...state.tabs,
          {
            tabId,
            collectionSlug: action.collectionSlug,
            request: action.request,
            dirty: false,
            lastOutcome: null,
            previousBodies: [],
          },
        ],
        activeTabId: tabId,
      };
    }

    case "NEW_TAB": {
      const tabId = nextTabId();
      return {
        tabs: [
          ...state.tabs,
          {
            tabId,
            collectionSlug: action.collectionSlug,
            request: createBlankRequest(),
            dirty: false,
            lastOutcome: null,
            previousBodies: [],
          },
        ],
        activeTabId: tabId,
      };
    }

    case "ACTIVATE_TAB": {
      if (!state.tabs.some((t) => t.tabId === action.tabId)) return state;
      return { ...state, activeTabId: action.tabId };
    }

    case "CLOSE_TAB": {
      const idx = state.tabs.findIndex((t) => t.tabId === action.tabId);
      if (idx === -1) return state;

      if (state.tabs.length === 1) {
        const colSlug = state.tabs[0].collectionSlug;
        return createInitialTabsState(colSlug, createBlankRequest());
      }

      const nextTabs = state.tabs.filter((t) => t.tabId !== action.tabId);
      const nextActive =
        state.activeTabId === action.tabId
          ? nextTabs[Math.min(idx, nextTabs.length - 1)].tabId
          : state.activeTabId;

      return { tabs: nextTabs, activeTabId: nextActive };
    }

    case "UPDATE_REQUEST": {
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.tabId === action.tabId
            ? { ...t, request: action.request, dirty: true }
            : t
        ),
      };
    }

    case "MARK_SAVED": {
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.tabId === action.tabId ? { ...t, dirty: false } : t
        ),
      };
    }

    case "RECORD_OUTCOME": {
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.tabId === action.tabId
            ? {
                ...t,
                lastOutcome: action.outcome,
                previousBodies: [
                  ...t.previousBodies.slice(-1),
                  action.outcome.response.body_text,
                ],
              }
            : t
        ),
      };
    }

    case "RESET_TO_REQUEST": {
      return createInitialTabsState(action.collectionSlug, action.request);
    }

    default:
      return state;
  }
}
