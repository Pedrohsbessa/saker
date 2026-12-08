import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createStarterWorkspace } from "../../lib/ipc";
import { WorkspaceSidebar } from "../WorkspaceSidebar";

function makeProps(overrides: Partial<Parameters<typeof WorkspaceSidebar>[0]> = {}) {
  return {
    workspace: createStarterWorkspace(),
    activeCollectionSlug: "demo-store",
    activeRequestId: "req-health",
    isHttpMode: true,
    history: [],
    onOpenRequest: vi.fn(),
    onNewRequest: vi.fn(),
    onDuplicateRequest: vi.fn().mockResolvedValue(undefined),
    onDeleteRequest: vi.fn().mockResolvedValue(undefined),
    onMoveRequest: vi.fn().mockResolvedValue(undefined),
    onCreateCollection: vi.fn().mockResolvedValue(undefined),
    onDeleteCollection: vi.fn().mockResolvedValue(undefined),
    onExportCollection: vi.fn().mockResolvedValue(undefined),
    onCreateFolder: vi.fn().mockResolvedValue(undefined),
    onRenameFolder: vi.fn().mockResolvedValue(undefined),
    onDeleteFolder: vi.fn().mockResolvedValue(undefined),
    onReplayHistory: vi.fn(),
    onClearHistory: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("WorkspaceSidebar Collections & Nested Folders Tree", () => {
  it("renders nested folders and filters requests interactively", () => {
    render(<WorkspaceSidebar {...makeProps()} />);

    expect(screen.getByText("Demo Store API")).toBeTruthy();
    expect(screen.getByText("orders")).toBeTruthy();
    expect(screen.getByText("Health Check")).toBeTruthy();
    expect(screen.getByText("Create Order")).toBeTruthy();

    const search = screen.getByLabelText("Filter collections, folders, and requests");
    fireEvent.change(search, { target: { value: "orders" } });
    expect(screen.getByText("Create Order")).toBeTruthy();
    expect(screen.queryByText("Health Check")).toBeNull();
  });

  it("opens New Collection modal and calls onCreateCollection for proj1", async () => {
    const onCreateCollection = vi.fn().mockResolvedValue(undefined);
    render(<WorkspaceSidebar {...makeProps({ onCreateCollection })} />);

    const newGroupBtn = screen.getByRole("button", { name: /New Group/i });
    expect(newGroupBtn.className).toContain("whitespace-nowrap");
    fireEvent.click(newGroupBtn);
    const nameInput = screen.getByLabelText("Collection Name");
    fireEvent.change(nameInput, { target: { value: "proj1" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Collection/i }));

    await waitFor(() => {
      expect(onCreateCollection).toHaveBeenCalledWith("proj1", "");
    });
  });

  it("opens New Folder modal inside a collection and calls onCreateFolder", async () => {
    const onCreateFolder = vi.fn().mockResolvedValue(undefined);
    render(<WorkspaceSidebar {...makeProps({ onCreateFolder })} />);

    fireEvent.click(screen.getByLabelText("New folder in Demo Store API"));
    const folderInput = screen.getByLabelText("Folder Path");
    fireEvent.change(folderInput, { target: { value: "auth/oauth" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Folder/i }));

    await waitFor(() => {
      expect(onCreateFolder).toHaveBeenCalledWith("demo-store", "auth/oauth");
    });
  });

  it("renders helpful Empty State with CTA when workspace has 0 collections", () => {
    const emptyWs = { ...createStarterWorkspace(), collections: [] };
    render(<WorkspaceSidebar {...makeProps({ workspace: emptyWs })} />);
    expect(screen.getByText("No collections yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Create First Collection/i })).toBeTruthy();
  });
});
