import { describe, expect, it } from "vitest";
import { createInitialTabsState, tabsReducer } from "../tabsReducer";
import type { ExecutionOutcome, SavedRequest } from "../types";

function makeReq(id: string, name: string): SavedRequest {
  return {
    version: 1,
    id,
    name,
    protocol: "http",
    tags: [],
    sort_order: 1,
    http: {
      method: "GET",
      url: `http://127.0.0.1:4010/${id}`,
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

function makeOutcome(reqId: string, body: string): ExecutionOutcome {
  return {
    request_id: reqId,
    request_name: reqId,
    resolved_url: "http://127.0.0.1:4010",
    resolved_method: "GET",
    response: {
      status: 200,
      status_text: "OK",
      http_version: "HTTP/1.1",
      final_url: "http://127.0.0.1:4010",
      headers: [],
      cookies: [],
      body_text: body,
      body_is_binary: false,
      timings: { total_ms: 12 },
      size: { headers_bytes: 10, body_bytes: body.length, total_bytes: 10 + body.length },
      timestamp: new Date().toISOString(),
    },
    assertions: [],
    script_tests: [],
    console_logs: [],
    env_updates: [],
    passed: true,
  };
}

describe("tabsReducer (TDD Milestone 4)", () => {
  it("opens multiple requests as distinct tabs and deduplicates already-open request IDs", () => {
    const r1 = makeReq("r1", "Health");
    const r2 = makeReq("r2", "Orders");
    let state = createInitialTabsState("demo", r1);

    state = tabsReducer(state, { type: "OPEN_REQUEST", collectionSlug: "demo", request: r2 });
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe(state.tabs[1].tabId);

    // Re-opening r1 focuses existing tab instead of duplicating
    state = tabsReducer(state, { type: "OPEN_REQUEST", collectionSlug: "demo", request: r1 });
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe(state.tabs[0].tabId);
  });

  it("tracks dirty state, resets on save, and isolates response outcomes per tab", () => {
    const r1 = makeReq("r1", "Health");
    const r2 = makeReq("r2", "Orders");
    let state = createInitialTabsState("demo", r1);
    const tab1Id = state.tabs[0].tabId;

    state = tabsReducer(state, { type: "OPEN_REQUEST", collectionSlug: "demo", request: r2 });
    const tab2Id = state.tabs[1].tabId;

    state = tabsReducer(state, {
      type: "UPDATE_REQUEST",
      tabId: tab2Id,
      request: { ...r2, name: "Orders Edited" },
    });
    expect(state.tabs[1].dirty).toBe(true);
    expect(state.tabs[0].dirty).toBe(false);

    state = tabsReducer(state, {
      type: "RECORD_OUTCOME",
      tabId: tab2Id,
      outcome: makeOutcome("r2", '{"v":1}'),
    });
    state = tabsReducer(state, {
      type: "RECORD_OUTCOME",
      tabId: tab2Id,
      outcome: makeOutcome("r2", '{"v":2}'),
    });
    expect(state.tabs[1].previousBodies).toEqual(['{"v":1}', '{"v":2}']);
    expect(state.tabs[0].lastOutcome).toBeNull();

    state = tabsReducer(state, { type: "MARK_SAVED", tabId: tab2Id });
    expect(state.tabs[1].dirty).toBe(false);
    expect(state.tabs[0].tabId).toBe(tab1Id);
  });

  it("closes active tab gracefully and creates a fresh untitled tab when closing the last tab", () => {
    const r1 = makeReq("r1", "Health");
    const r2 = makeReq("r2", "Orders");
    let state = createInitialTabsState("demo", r1);
    state = tabsReducer(state, { type: "OPEN_REQUEST", collectionSlug: "demo", request: r2 });

    const tab2Id = state.tabs[1].tabId;
    state = tabsReducer(state, { type: "CLOSE_TAB", tabId: tab2Id });
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe(state.tabs[0].tabId);

    // Closing final tab keeps studio operational with a fresh untitled request tab
    state = tabsReducer(state, { type: "CLOSE_TAB", tabId: state.tabs[0].tabId });
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].request.name).toBe("Untitled Request");
  });
});
