import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { VariableUrlInput } from "../VariableUrlInput";
import type { VariableSuggestion } from "../../lib/variableSuggestions";

const catalog = new Map<string, VariableSuggestion>([
  [
    "base_url",
    {
      key: "base_url",
      value: "http://127.0.0.1:4010",
      scope: "environment",
      isSecret: false,
      detail: "env(local) · http://127.0.0.1:4010",
    },
  ],
  [
    "api_token",
    {
      key: "api_token",
      value: "•••",
      scope: "vault",
      isSecret: true,
      detail: "vault · encrypted secret",
    },
  ],
]);

function Harness({ initial = "" }: { initial?: string }) {
  const [url, setUrl] = useState(initial);
  return <VariableUrlInput value={url} onChange={setUrl} variables={catalog} />;
}

describe("VariableUrlInput", () => {
  it("opens autocomplete on '{{' and inserts selected variable cleanly", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("Request URL") as HTMLInputElement;

    await user.click(input);
    await user.type(input, "{{{{ba");

    const option = await screen.findByRole("option", { name: /base_url/i });
    await user.click(option);

    expect(input.value).toBe("{{base_url}}");
  });

  it("shows live resolved preview when focused on a templated URL", async () => {
    const user = userEvent.setup();
    render(<Harness initial="{{base_url}}/api/orders?key={{api_token}}" />);
    const input = screen.getByLabelText("Request URL");

    await user.click(input);
    expect(
      screen.getByText(/http:\/\/127\.0\.0\.1:4010\/api\/orders\?key=•••/)
    ).toBeInTheDocument();
  });
});
