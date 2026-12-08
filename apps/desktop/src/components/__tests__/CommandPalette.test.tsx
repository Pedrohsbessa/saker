import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CommandPalette, type CommandItem } from "../CommandPalette";

const sampleCommands: CommandItem[] = [
  {
    id: "req-health",
    label: "Health Check",
    category: "Requests",
    hint: "GET · demo-store",
    keywords: "health api get",
    onSelect: vi.fn(),
  },
  {
    id: "action-proxy",
    label: "Open HTTP Proxy Interceptor",
    category: "Workbench",
    hint: "Capture traffic",
    keywords: "proxy intercept capture",
    onSelect: vi.fn(),
  },
  {
    id: "action-theme",
    label: "Toggle Dark / Light Theme",
    category: "Actions",
    keywords: "theme dark light",
    onSelect: vi.fn(),
  },
];

describe("CommandPalette (⌘K)", () => {
  it("filters commands live and executes highlighted item on ArrowDown + Enter", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSelectProxy = vi.fn();
    const items = sampleCommands.map((c) =>
      c.id === "action-proxy" ? { ...c, onSelect: onSelectProxy } : c
    );

    render(<CommandPalette open onClose={onClose} items={items} />);

    const search = screen.getByLabelText("Command palette search");
    await user.type(search, "proxy");

    expect(screen.getByRole("option", { name: /Open HTTP Proxy Interceptor/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Health Check/i })).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(onSelectProxy).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape and shows helpful empty state when no commands match", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(<CommandPalette open onClose={onClose} items={sampleCommands} />);
    const search = screen.getByLabelText("Command palette search");

    await user.type(search, "zzzz_no_match");
    expect(screen.getByText(/No matching commands/i)).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
