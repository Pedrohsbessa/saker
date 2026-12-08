import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeEditor } from "../CodeEditor";
import type { VariableSuggestion } from "../../lib/variableSuggestions";

const mockCatalog = new Map<string, VariableSuggestion>([
  [
    "base_url",
    {
      key: "base_url",
      value: "http://127.0.0.1:4010",
      scope: "environment",
      isSecret: false,
      detail: "env · http://127.0.0.1:4010",
    },
  ],
]);

describe("CodeEditor (CodeMirror 6)", () => {
  it("renders JSON content, live syntax status, and highlights resolved vs unresolved {{vars}}", () => {
    const onChange = vi.fn();
    const { container } = render(
      <CodeEditor
        value={'{\n  "target": "{{base_url}}",\n  "unknown": "{{missing_var}}"\n}'}
        onChange={onChange}
        language="json"
        variables={mockCatalog}
        ariaLabel="Request JSON body"
      />
    );

    expect(screen.getByLabelText("Request JSON body")).toBeInTheDocument();
    expect(screen.getByText("Valid JSON")).toBeInTheDocument();
    expect(container.querySelector(".cm-kestrel-var-resolved")).not.toBeNull();
    expect(container.querySelector(".cm-kestrel-var-unresolved")).not.toBeNull();
  });

  it("displays syntax error diagnostic for invalid JSON", () => {
    render(
      <CodeEditor
        value='{"invalid": }'
        onChange={vi.fn()}
        language="json"
        variables={mockCatalog}
        ariaLabel="Broken JSON body"
      />
    );

    expect(screen.getByText(/JSON syntax/i)).toBeInTheDocument();
  });
});
