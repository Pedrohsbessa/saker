import { describe, expect, it } from "vitest";
import {
  buildPmScriptCompletions,
  buildVariableCompletions,
  collectVariableCatalog,
  interpolatePreview,
  validateTemplateJson,
} from "../variableSuggestions";
import type { Collection, Environment, Workspace } from "../types";

const sampleEnv: Environment = {
  version: 1,
  name: "local",
  variables: [
    { key: "base_url", value: "http://127.0.0.1:4010", enabled: true, secret: false },
    { key: "shared_key", value: "from_env", enabled: true, secret: false },
    { key: "disabled_var", value: "should_not_appear", enabled: false, secret: false },
    { key: "api_token", value: "", enabled: true, secret: true },
  ],
};

const sampleCollection: Collection = {
  version: 1,
  id: "c1",
  slug: "demo",
  name: "Demo",
  auth: { type: "none" },
  variables: [
    { key: "shared_key", value: "from_collection", enabled: true, secret: false },
    { key: "region", value: "sa-east-1", enabled: true, secret: false },
  ],
  scripts: {},
  folders: [],
  requests: [],
};

const sampleWorkspace: Workspace = {
  root_path: "/tmp/demo",
  manifest: {
    version: 1,
    name: "Demo WS",
    active_environment: "local",
    globals: [
      { key: "shared_key", value: "from_global", enabled: true, secret: false },
      { key: "app_name", value: "kestrel", enabled: true, secret: false },
    ],
  },
  collections: [sampleCollection],
  environments: [sampleEnv],
};

describe("variableSuggestions (TDD Milestone 1)", () => {
  it("resolves scope precedence (env > collection > global > vault > dynamic) and masks secrets", () => {
    const catalog = collectVariableCatalog(sampleWorkspace, sampleCollection, ["api_token", "stripe_key"]);

    expect(catalog.get("shared_key")).toMatchObject({
      value: "from_env",
      scope: "environment",
      isSecret: false,
    });
    expect(catalog.get("region")).toMatchObject({
      value: "sa-east-1",
      scope: "collection",
    });
    expect(catalog.get("app_name")).toMatchObject({
      value: "kestrel",
      scope: "global",
    });
    expect(catalog.has("disabled_var")).toBe(false);

    expect(catalog.get("api_token")).toMatchObject({
      scope: "vault",
      isSecret: true,
    });
    expect(catalog.get("stripe_key")).toMatchObject({
      scope: "vault",
      isSecret: true,
    });
    expect(catalog.get("$uuid")).toMatchObject({
      scope: "dynamic",
    });
  });

  it("builds filtered {{variable}} completions without duplicating closing braces", () => {
    const catalog = collectVariableCatalog(sampleWorkspace, sampleCollection, ["api_token"]);

    const envMatches = buildVariableCompletions("base", false, catalog);
    expect(envMatches.length).toBe(1);
    expect(envMatches[0].label).toBe("base_url");
    expect(envMatches[0].apply).toBe("base_url}}");

    const alreadyClosed = buildVariableCompletions("base", true, catalog);
    expect(alreadyClosed[0].apply).toBe("base_url");

    const dynMatches = buildVariableCompletions("$uu", false, catalog);
    expect(dynMatches.some((m) => m.label === "$uuid")).toBe(true);
  });

  it("provides Postman pm.* API completions for JavaScript scripts", () => {
    const matches = buildPmScriptCompletions("pm.res");
    expect(matches.some((m) => m.label === "pm.response.json()")).toBe(true);
    expect(matches.some((m) => m.label === "pm.response.to.have.status()")).toBe(true);

    const allPm = buildPmScriptCompletions("pm.");
    expect(allPm.some((m) => m.label === "pm.test()")).toBe(true);
    expect(allPm.some((m) => m.label === "pm.environment.set()")).toBe(true);
  });

  it("computes resolved template previews and marks unresolved variables", () => {
    const catalog = collectVariableCatalog(sampleWorkspace, sampleCollection, ["api_token"]);
    const preview = interpolatePreview("{{base_url}}/v1/{{missing}}?token={{api_token}}", catalog);

    expect(preview.resolvedText).toBe("http://127.0.0.1:4010/v1/{{missing}}?token=•••");
    expect(preview.tokens).toHaveLength(3);
    expect(preview.tokens[0]).toMatchObject({ key: "base_url", resolved: true });
    expect(preview.tokens[1]).toMatchObject({ key: "missing", resolved: false });
    expect(preview.tokens[2]).toMatchObject({ key: "api_token", resolved: true, isSecret: true });
  });

  it("validates JSON containing {{template}} variables without false positives", () => {
    expect(
      validateTemplateJson('{"url": "{{base_url}}", "count": {{$randomInt}}, "ok": true}').valid
    ).toBe(true);
    expect(validateTemplateJson('{"broken": }').valid).toBe(false);
    expect(validateTemplateJson("   ").valid).toBe(true);
  });
});
