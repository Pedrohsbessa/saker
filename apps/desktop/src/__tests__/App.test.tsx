import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createStarterWorkspace, kestrelIpc } from "../lib/ipc";

describe("Kestrel Studio App Integration (Milestones 1–4)", () => {
  it("opens native OS directory picker when clicking Open Workspace and loads selected folder", async () => {
    const user = userEvent.setup();
    const pickSpy = vi
      .spyOn(kestrelIpc, "pickDirectory")
      .mockResolvedValue("/Users/test/my-api-repo");
    const openSpy = vi.spyOn(kestrelIpc, "workspaceOpen").mockResolvedValue({
      ...createStarterWorkspace(),
      root_path: "/Users/test/my-api-repo",
      manifest: {
        ...createStarterWorkspace().manifest,
        name: "My API Repo",
      },
    });

    render(<App />);
    await user.click(screen.getByRole("button", { name: /Kestrel Demo Workspace.*Open/i }));

    expect(pickSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith("/Users/test/my-api-repo");
    expect(
      await screen.findByRole("button", { name: /My API Repo.*Open/i })
    ).toBeInTheDocument();

    pickSpy.mockRestore();
    openSpy.mockRestore();
  });

  it("opens multiple tabs from sidebar, switches cleanly, and navigates modes via ⌘K Command Palette", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Initial tab is Health Check
    const tabsList = screen.getByRole("tablist", { name: "Open request tabs" });
    expect(tabsList).toHaveTextContent("Health Check");

    // Click Create Order in sidebar -> opens a 2nd tab
    await user.click(screen.getByRole("button", { name: /^POST\s+Create Order$/i }));
    expect(tabsList).toHaveTextContent("Health Check");
    expect(tabsList).toHaveTextContent("Create Order");

    // Open Command Palette via button and jump to HTTP Proxy Interceptor
    await user.click(screen.getByRole("button", { name: /Open Command Palette/i }));
    const search = screen.getByLabelText("Command palette search");
    await user.type(search, "proxy");
    await user.keyboard("{Enter}");

    expect(screen.getByText("HTTP Proxy Interceptor")).toBeInTheDocument();

    // Jump to gRPC Reflection studio via ⌘K shortcut
    await user.keyboard("{Control>}k{/Control}");
    const search2 = screen.getByLabelText("Command palette search");
    await user.type(search2, "grpc");
    await user.keyboard("{Enter}");

    expect(screen.getByText("Dynamic gRPC Studio")).toBeInTheDocument();
  });
});
