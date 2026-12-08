import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import {
  bracketMatching,
  defaultHighlightStyle,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState, StateEffect, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightActiveLine,
  hoverTooltip,
  keymap,
  lineNumbers,
  MatchDecorator,
  placeholder as cmPlaceholder,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { cn } from "../lib/cn";
import {
  buildPmScriptCompletions,
  buildVariableCompletions,
  validateTemplateJson,
  type VariableSuggestion,
} from "../lib/variableSuggestions";

export type CodeEditorLanguage = "json" | "javascript" | "graphql" | "plain";

export interface CodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  language?: CodeEditorLanguage;
  variables?: Map<string, VariableSuggestion>;
  placeholder?: string;
  readOnly?: boolean;
  minHeight?: string;
  maxHeight?: string;
  className?: string;
  ariaLabel?: string;
  onSubmit?: () => void;
  showJsonStatus?: boolean;
}

const refreshVariablesEffect = StateEffect.define<null>();

const kestrelHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--cm-prop)" },
  { tag: tags.string, color: "var(--cm-str)" },
  { tag: tags.number, color: "var(--cm-num)" },
  { tag: tags.bool, color: "var(--cm-bool)" },
  { tag: tags.null, color: "var(--cm-null)" },
  { tag: tags.keyword, color: "var(--cm-kw)", fontWeight: "600" },
  { tag: tags.comment, color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: tags.function(tags.variableName), color: "var(--cm-fn)" },
  { tag: tags.punctuation, color: "var(--cm-punct)" },
]);

const kestrelEditorTheme = EditorView.theme({
  "&": {
    backgroundColor: "var(--bg-surface-1)",
    color: "var(--fg-primary)",
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    lineHeight: "1.6",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    overflow: "auto",
  },
  ".cm-content": {
    padding: "10px 8px",
    caretColor: "var(--accent-primary)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--bg-surface-1)",
    color: "var(--fg-muted)",
    borderRight: "1px solid var(--border-subtle)",
    userSelect: "none",
    minWidth: "34px",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--bg-surface-2)",
    color: "var(--fg-secondary)",
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(245, 158, 11, 0.05)",
  },
  "&.cm-focused .cm-cursor": {
    borderLeftColor: "var(--accent-primary)",
    borderLeftWidth: "2px",
  },
  "&.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "rgba(245, 158, 11, 0.22)",
  },
  ".cm-tooltip": {
    border: "1px solid var(--border-strong)",
    backgroundColor: "var(--bg-surface-2)",
    color: "var(--fg-primary)",
    borderRadius: "8px",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
  },
  ".cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-mono)",
    fontSize: "11.5px",
    padding: "4px",
  },
  ".cm-tooltip-autocomplete > ul > li": {
    padding: "4px 8px",
    borderRadius: "5px",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "rgba(245, 158, 11, 0.2)",
    color: "var(--fg-primary)",
  },
  ".cm-completionDetail": {
    color: "var(--fg-muted)",
    marginLeft: "10px",
    fontStyle: "normal",
    fontSize: "10.5px",
  },
});

function createVariableHighlighter(
  variablesRef: React.RefObject<Map<string, VariableSuggestion>>
): Extension {
  const matcher = new MatchDecorator({
    regexp: /\{\{\s*([^{}]+?)\s*\}\}/g,
    decoration: (match) => {
      const key = (match[1] ?? "").trim();
      const entry = variablesRef.current.get(key);
      if (entry?.isSecret) {
        return Decoration.mark({ class: "cm-kestrel-var-secret" });
      }
      if (entry || key.startsWith("$env:")) {
        return Decoration.mark({ class: "cm-kestrel-var-resolved" });
      }
      return Decoration.mark({ class: "cm-kestrel-var-unresolved" });
    },
  });

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = matcher.createDeco(view);
      }
      update(update: ViewUpdate) {
        const varsRefreshed = update.transactions.some((tr) =>
          tr.effects.some((ef) => ef.is(refreshVariablesEffect))
        );
        if (varsRefreshed) {
          this.decorations = matcher.createDeco(update.view);
        } else {
          this.decorations = matcher.updateDeco(update, this.decorations);
        }
      }
    },
    { decorations: (v) => v.decorations }
  );
}

function createVariableHover(
  variablesRef: React.RefObject<Map<string, VariableSuggestion>>
): Extension {
  return hoverTooltip((view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const rel = pos - line.from;
    const regex = /\{\{\s*([^{}]+?)\s*\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line.text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (rel >= start && rel <= end) {
        const key = (m[1] ?? "").trim();
        const entry = variablesRef.current.get(key);
        return {
          pos: line.from + start,
          end: line.from + end,
          above: true,
          create() {
            const dom = document.createElement("div");
            dom.className = "px-2.5 py-1.5 text-[11px] font-mono space-y-0.5 max-w-xs";
            const title = document.createElement("div");
            title.className = "font-semibold";
            title.textContent = entry ? `${key} (${entry.scope})` : `${key} (unresolved)`;
            const body = document.createElement("div");
            body.className = "opacity-80 break-all";
            body.textContent = entry
              ? entry.isSecret
                ? "Encrypted in .kestrel.vault (redacted)"
                : entry.value
              : "Not defined in active environment, collection, globals, or vault.";
            dom.append(title, body);
            return { dom };
          },
        };
      }
    }
    return null;
  });
}

function createCompletionSource(
  languageRef: React.RefObject<CodeEditorLanguage>,
  variablesRef: React.RefObject<Map<string, VariableSuggestion>>
) {
  return (context: CompletionContext): CompletionResult | null => {
    const varMatch = context.matchBefore(/\{\{[\w$.:-]*$/);
    if (varMatch) {
      const prefix = varMatch.text.slice(2);
      const after = context.state.sliceDoc(context.pos, context.pos + 2);
      const hasClosing = after === "}}";
      const options = buildVariableCompletions(prefix, hasClosing, variablesRef.current);
      if (options.length === 0) return null;
      return {
        from: varMatch.from + 2,
        options,
        validFor: /^[\w$.:-]*$/,
      };
    }

    if (languageRef.current === "javascript") {
      const pmMatch = context.matchBefore(/pm\.[a-zA-Z0-9_.]*$/);
      if (pmMatch) {
        const options = buildPmScriptCompletions(pmMatch.text);
        if (options.length === 0) return null;
        return {
          from: pmMatch.from,
          options,
          validFor: /^pm\.[a-zA-Z0-9_.]*$/,
        };
      }
    }

    return null;
  };
}

function languageExtension(language: CodeEditorLanguage): Extension {
  switch (language) {
    case "json":
      return json();
    case "javascript":
      return javascript();
    case "graphql":
    case "plain":
    default:
      return [];
  }
}

export function CodeEditor({
  value,
  onChange,
  language = "plain",
  variables,
  placeholder,
  readOnly = false,
  minHeight = "180px",
  maxHeight = "420px",
  className,
  ariaLabel = "Code editor",
  onSubmit,
  showJsonStatus = true,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);
  const languageRef = useRef<CodeEditorLanguage>(language);
  const variablesRef = useRef<Map<string, VariableSuggestion>>(variables ?? new Map());
  const langCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());

  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    onSubmitRef.current = onSubmit;
    languageRef.current = language;
    variablesRef.current = variables ?? new Map();
  }, [onChange, onSubmit, language, variables]);

  const jsonCheck = useMemo(() => {
    if (language !== "json" || !showJsonStatus) return null;
    return validateTemplateJson(value);
  }, [language, showJsonStatus, value]);

  useEffect(() => {
    if (!containerRef.current) return;

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      syntaxHighlighting(kestrelHighlightStyle),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      kestrelEditorTheme,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
      langCompartment.current.of(languageExtension(languageRef.current)),
      readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
      createVariableHighlighter(variablesRef),
      createVariableHover(variablesRef),
      autocompletion({
        override: [createCompletionSource(languageRef, variablesRef)],
        activateOnTyping: true,
        maxRenderedOptions: 20,
      }),
      // Note: omit indentWithTab so Tab moves keyboard focus cleanly (WCAG 2.1.2 — no keyboard trap).
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            if (onSubmitRef.current) {
              onSubmitRef.current();
              return true;
            }
            return false;
          },
        },
        ...closeBracketsKeymap,
        ...completionKeymap,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current?.(update.state.doc.toString());
        }
      }),
    ];

    if (placeholder) {
      extensions.push(cmPlaceholder(placeholder));
    }

    const state = EditorState.create({ doc: value, extensions });
    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Only recreate editor when identity-level props change; language & readOnly reconfigure via compartments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaLabel, placeholder]);

  // Reconfigure syntax language without destroying undo/redo history
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(languageExtension(language)),
    });
  }, [language]);

  // Synchronize external value updates (e.g., switching tabs or requests)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Synchronize readOnly dynamically
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  // Trigger full variable highlight rebuild when environment/vault catalog changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: refreshVariablesEffect.of(null) });
  }, [variables]);

  return (
    <div
      className={cn(
        "flex flex-col rounded-[8px] border border-border-subtle bg-surface-1 overflow-hidden focus-within:border-accent transition-colors",
        className
      )}
    >
      <div
        ref={containerRef}
        className="w-full overflow-auto"
        style={{ minHeight, maxHeight }}
      />
      {jsonCheck && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-center justify-between border-t border-border-subtle px-2.5 py-1 text-[11px] font-mono",
            jsonCheck.valid
              ? "bg-surface-2 text-fg-muted"
              : "bg-danger/10 text-danger"
          )}
        >
          <span className="flex items-center gap-1.5">
            {jsonCheck.valid ? (
              <>
                <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" />
                Valid JSON
              </>
            ) : (
              <>
                <AlertTriangle className="h-3 w-3 text-danger" aria-hidden="true" />
                JSON syntax: {jsonCheck.error}
              </>
            )}
          </span>
          <span className="text-[10px] text-fg-muted">
            Type <code className="text-accent">{"{{"}</code> for variables
          </span>
        </div>
      )}
    </div>
  );
}
