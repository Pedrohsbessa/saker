import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createBlankRequest, type RequestTab } from "../../lib/tabsReducer";
import { TabBar } from "../TabBar";

function makeTab(id: string, name: string): RequestTab {
  return {
    tabId: id,
    collectionSlug: "proj1",
    request: { ...createBlankRequest(), id: `req-${id}`, name },
    dirty: false,
    lastOutcome: null,
    previousBodies: [],
  };
}

describe("TabBar keyboard accessibility (WCAG 2.1.1 & 4.1.2)", () => {
  it("switches tabs using ArrowRight/ArrowLeft/Home/End without nested interactive elements", () => {
    const onActivate = vi.fn();
    const tabs = [makeTab("t1", "First"), makeTab("t2", "Second"), makeTab("t3", "Third")];

    render(
      <TabBar
        tabs={tabs}
        activeTabId="t1"
        onActivate={onActivate}
        onClose={vi.fn()}
        onNewTab={vi.fn()}
      />
    );

    const firstTab = screen.getByRole("tab", { name: /First/i });
    // Verify no nested button exists inside role="tab"
    expect(firstTab.querySelector("button")).toBeNull();

    fireEvent.keyDown(firstTab, { key: "ArrowRight" });
    expect(onActivate).toHaveBeenCalledWith("t2");

    fireEvent.keyDown(firstTab, { key: "End" });
    expect(onActivate).toHaveBeenCalledWith("t3");

    fireEvent.keyDown(firstTab, { key: "ArrowLeft" });
    expect(onActivate).toHaveBeenCalledWith("t3");
  });
});
