import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui/primitives";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({
      error,
      componentStack: info.componentStack ?? null,
    });
    console.error("[Kestrel ErrorBoundary]", error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ error: null, componentStack: null });
    window.location.reload();
  };

  handleResetState = () => {
    this.setState({ error: null, componentStack: null });
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex h-dvh w-screen items-center justify-center bg-canvas p-6 text-fg-primary"
      >
        <div className="w-full max-w-xl rounded-[10px] border border-danger/40 bg-surface-1 p-6 shadow-2xl space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-danger/35 bg-danger/10 text-danger">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h1 className="font-display text-base font-semibold text-fg-primary">
                Kestrel Studio encountered a rendering error
              </h1>
              <p className="text-xs text-fg-secondary">
                The UI recovered safely instead of closing. You can reload the studio or inspect the
                diagnostic trace below.
              </p>
            </div>
          </div>

          <div className="rounded-[8px] border border-border-subtle bg-surface-2 p-3 font-mono text-xs text-danger break-words">
            {this.state.error.name}: {this.state.error.message}
          </div>

          {(this.state.error.stack || this.state.componentStack) && (
            <details className="rounded-[8px] border border-border-subtle bg-surface-2 p-3">
              <summary className="cursor-pointer text-xs font-medium text-fg-secondary">
                Diagnostic stack trace
              </summary>
              <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-fg-muted">
                {this.state.error.stack}
                {this.state.componentStack ? `\n\nComponent Stack:${this.state.componentStack}` : ""}
              </pre>
            </details>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" size="md" onClick={this.handleResetState}>
              Try Recovering
            </Button>
            <Button variant="primary" size="md" onClick={this.handleReload}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reload Kestrel Studio
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
