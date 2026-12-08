import type { Collection, Workspace } from "./types";

export type VariableScopeKind = "environment" | "collection" | "global" | "vault" | "dynamic";

export interface VariableSuggestion {
  key: string;
  value: string;
  scope: VariableScopeKind;
  isSecret: boolean;
  detail: string;
}

export interface CompletionItemSpec {
  label: string;
  apply: string;
  type: string;
  detail: string;
  info?: string;
}

export interface InterpolatedToken {
  key: string;
  resolved: boolean;
  value: string;
  scope?: VariableScopeKind;
  isSecret: boolean;
}

export interface TemplatePreview {
  resolvedText: string;
  tokens: InterpolatedToken[];
  hasUnresolved: boolean;
}

export const DYNAMIC_VARIABLES: readonly { key: string; sample: string; detail: string }[] = [
  { key: "$uuid", sample: "<uuid-v4>", detail: "dynamic · Random RFC4122 UUID v4" },
  { key: "$guid", sample: "<uuid-v4>", detail: "dynamic · Alias for $uuid" },
  { key: "$timestamp", sample: "<unix-sec>", detail: "dynamic · Current Unix epoch seconds" },
  { key: "$timestampMs", sample: "<unix-ms>", detail: "dynamic · Current Unix epoch ms" },
  { key: "$isoTimestamp", sample: "<iso-8601>", detail: "dynamic · Current UTC ISO-8601 timestamp" },
  { key: "$randomInt", sample: "<0..999>", detail: "dynamic · Random integer 0–999" },
  { key: "$randomBoolean", sample: "<bool>", detail: "dynamic · Random true/false" },
  { key: "$randomEmail", sample: "user@example.test", detail: "dynamic · Synthetic test email" },
  { key: "$randomName", sample: "Ada Lovelace", detail: "dynamic · Synthetic test full name" },
];

export const PM_SCRIPT_COMPLETIONS: readonly CompletionItemSpec[] = [
  {
    label: "pm.test()",
    apply: 'pm.test("", function () {\n  \n});',
    type: "function",
    detail: "Define a Postman-compatible test assertion block",
  },
  {
    label: "pm.expect()",
    apply: "pm.expect().to.equal()",
    type: "function",
    detail: "Chai-style BDD expectation assertion",
  },
  {
    label: "pm.response.json()",
    apply: "pm.response.json()",
    type: "method",
    detail: "Parse HTTP response body as JSON",
  },
  {
    label: "pm.response.text()",
    apply: "pm.response.text()",
    type: "method",
    detail: "Read raw HTTP response text",
  },
  {
    label: "pm.response.code",
    apply: "pm.response.code",
    type: "property",
    detail: "Numeric HTTP status code (e.g. 200)",
  },
  {
    label: "pm.response.responseTime",
    apply: "pm.response.responseTime",
    type: "property",
    detail: "Total request duration in milliseconds",
  },
  {
    label: "pm.response.headers.get()",
    apply: 'pm.response.headers.get("content-type")',
    type: "method",
    detail: "Get response header value (case-insensitive)",
  },
  {
    label: "pm.response.to.have.status()",
    apply: "pm.response.to.have.status(200)",
    type: "method",
    detail: "Assert response HTTP status code or reason text",
  },
  {
    label: "pm.response.to.have.header()",
    apply: 'pm.response.to.have.header("content-type")',
    type: "method",
    detail: "Assert presence/value of a response header",
  },
  {
    label: "pm.response.to.be.ok",
    apply: "pm.response.to.be.ok()",
    type: "method",
    detail: "Assert 2xx HTTP response status",
  },
  {
    label: "pm.environment.get()",
    apply: 'pm.environment.get("")',
    type: "method",
    detail: "Read active environment variable",
  },
  {
    label: "pm.environment.set()",
    apply: 'pm.environment.set("key", "value")',
    type: "method",
    detail: "Set active environment variable for chained requests",
  },
  {
    label: "pm.environment.unset()",
    apply: 'pm.environment.unset("")',
    type: "method",
    detail: "Remove active environment variable",
  },
  {
    label: "pm.variables.get()",
    apply: 'pm.variables.get("")',
    type: "method",
    detail: "Read resolved variable across local/env/collection/global",
  },
  {
    label: "pm.variables.set()",
    apply: 'pm.variables.set("key", "value")',
    type: "method",
    detail: "Set local request-scoped variable",
  },
  {
    label: "pm.collectionVariables.get()",
    apply: 'pm.collectionVariables.get("")',
    type: "method",
    detail: "Read collection variable",
  },
  {
    label: "pm.collectionVariables.set()",
    apply: 'pm.collectionVariables.set("key", "value")',
    type: "method",
    detail: "Mutate collection variable",
  },
  {
    label: "pm.globals.get()",
    apply: 'pm.globals.get("")',
    type: "method",
    detail: "Read workspace global variable",
  },
  {
    label: "pm.request.headers.add()",
    apply: 'pm.request.headers.add({ key: "X-Custom", value: "" })',
    type: "method",
    detail: "Add or upsert an outgoing request header (Pre-request)",
  },
  {
    label: "pm.request.setUrl()",
    apply: 'pm.request.setUrl("")',
    type: "method",
    detail: "Override outgoing request URL (Pre-request)",
  },
];

/**
 * Collects all available template variables obeying Kestrel precedence:
 * environment > collection > global > vault secrets > dynamic ($uuid, etc.)
 * Vault secrets are always masked and never expose plaintext in UI suggestions.
 */
export function collectVariableCatalog(
  workspace: Workspace | null | undefined,
  activeCollection: Collection | null | undefined,
  vaultKeys: readonly string[] = [],
  extraLocalVars: readonly { key: string; value: string }[] = []
): Map<string, VariableSuggestion> {
  const map = new Map<string, VariableSuggestion>();

  // Lowest priority first so higher-precedence scopes overwrite cleanly
  for (const dyn of DYNAMIC_VARIABLES) {
    map.set(dyn.key, {
      key: dyn.key,
      value: dyn.sample,
      scope: "dynamic",
      isSecret: false,
      detail: dyn.detail,
    });
  }

  for (const key of vaultKeys) {
    if (!key.trim()) continue;
    map.set(key, {
      key,
      value: "•••",
      scope: "vault",
      isSecret: true,
      detail: "vault · encrypted AES-256-GCM secret",
    });
  }

  for (const g of workspace?.manifest.globals ?? []) {
    if (!g.enabled || !g.key.trim()) continue;
    if (g.secret) {
      map.set(g.key, {
        key: g.key,
        value: "•••",
        scope: "vault",
        isSecret: true,
        detail: "vault · encrypted secret",
      });
    } else {
      map.set(g.key, {
        key: g.key,
        value: g.value,
        scope: "global",
        isSecret: false,
        detail: `global · ${truncate(g.value, 42)}`,
      });
    }
  }

  for (const v of activeCollection?.variables ?? []) {
    if (!v.enabled || !v.key.trim()) continue;
    if (v.secret) {
      map.set(v.key, {
        key: v.key,
        value: "•••",
        scope: "vault",
        isSecret: true,
        detail: "vault · encrypted secret",
      });
    } else {
      map.set(v.key, {
        key: v.key,
        value: v.value,
        scope: "collection",
        isSecret: false,
        detail: `collection · ${truncate(v.value, 42)}`,
      });
    }
  }

  const activeEnvName = workspace?.manifest.active_environment;
  const activeEnv = workspace?.environments.find((e) => e.name === activeEnvName);
  for (const v of activeEnv?.variables ?? []) {
    if (!v.enabled || !v.key.trim()) continue;
    if (v.secret) {
      map.set(v.key, {
        key: v.key,
        value: "•••",
        scope: "vault",
        isSecret: true,
        detail: "vault · encrypted secret",
      });
    } else {
      map.set(v.key, {
        key: v.key,
        value: v.value,
        scope: "environment",
        isSecret: false,
        detail: `env(${activeEnv?.name}) · ${truncate(v.value, 42)}`,
      });
    }
  }

  for (const lv of extraLocalVars) {
    if (!lv.key.trim()) continue;
    map.set(lv.key, {
      key: lv.key,
      value: lv.value,
      scope: "environment",
      isSecret: false,
      detail: `local · ${truncate(lv.value, 42)}`,
    });
  }

  return map;
}

export function buildVariableCompletions(
  prefix: string,
  cursorFollowsClosingBraces: boolean,
  catalog: Map<string, VariableSuggestion>
): CompletionItemSpec[] {
  const needle = prefix.trim().toLowerCase();
  const suffix = cursorFollowsClosingBraces ? "" : "}}";
  const items: CompletionItemSpec[] = [];

  for (const item of catalog.values()) {
    if (!needle || item.key.toLowerCase().includes(needle)) {
      items.push({
        label: item.key,
        apply: `${item.key}${suffix}`,
        type: item.isSecret ? "constant" : item.scope === "dynamic" ? "function" : "variable",
        detail: item.detail,
        info: item.isSecret
          ? "Value stored encrypted in .kestrel.vault and redacted from logs."
          : `Resolved preview: ${item.value}`,
      });
    }
  }

  return items.sort((a, b) => {
    const aStarts = a.label.toLowerCase().startsWith(needle) ? 0 : 1;
    const bStarts = b.label.toLowerCase().startsWith(needle) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.label.localeCompare(b.label);
  });
}

export function buildPmScriptCompletions(prefix: string): CompletionItemSpec[] {
  const needle = prefix.toLowerCase();
  return PM_SCRIPT_COMPLETIONS.filter((c) => c.label.toLowerCase().startsWith(needle));
}

const TEMPLATE_TOKEN_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export function interpolatePreview(
  template: string,
  catalog: Map<string, VariableSuggestion>
): TemplatePreview {
  const tokens: InterpolatedToken[] = [];
  let hasUnresolved = false;

  const resolvedText = template.replace(TEMPLATE_TOKEN_RE, (fullMatch, rawKey: string) => {
    const key = rawKey.trim();
    const entry = catalog.get(key);
    if (entry) {
      tokens.push({
        key,
        resolved: true,
        value: entry.value,
        scope: entry.scope,
        isSecret: entry.isSecret,
      });
      return entry.value;
    }
    if (key.startsWith("$env:")) {
      tokens.push({
        key,
        resolved: true,
        value: `<${key}>`,
        scope: "dynamic",
        isSecret: false,
      });
      return `<${key}>`;
    }
    hasUnresolved = true;
    tokens.push({
      key,
      resolved: false,
      value: fullMatch,
      isSecret: false,
    });
    return fullMatch;
  });

  return { resolvedText, tokens, hasUnresolved };
}

/**
 * Validates JSON payloads while allowing Kestrel `{{variable}}` placeholders
 * both inside strings (`"{{base_url}}"`) and as standalone JSON values (`{{count}}`).
 */
export function validateTemplateJson(raw: string): { valid: boolean; error?: string } {
  if (!raw.trim()) return { valid: true };
  // Replace unquoted {{var}} with 0 and quoted "{{var}}" stays valid string
  const sanitized = raw.replace(
    /("(?:\\.|[^"\\])*")|\{\{\s*[^{}]+?\s*\}\}/g,
    (_match, quotedStr: string | undefined) => (quotedStr ? quotedStr : "0")
  );
  try {
    JSON.parse(sanitized);
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
