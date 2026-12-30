/**
 * Local safety net for the Thought Connections workspace.
 *
 * A runtime exception inside the formulas canvas (e.g. a bad recipe row or a
 * future render loop) must never white-screen the whole studio shell: this
 * boundary catches it, shows the exact error message, and offers a
 * "Recover / Reset View" action that remounts the workspace (bumping `key`).
 */
import React from "react";

interface FormulaErrorBoundaryProps {
  children: React.ReactNode;
}

interface FormulaErrorBoundaryState {
  error: Error | null;
  attempt: number;
}

export class FormulaErrorBoundary extends React.Component<
  FormulaErrorBoundaryProps,
  FormulaErrorBoundaryState
> {
  state: FormulaErrorBoundaryState = { error: null, attempt: 0 };

  static getDerivedStateFromError(
    error: unknown
  ): Pick<FormulaErrorBoundaryState, "error"> {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Keep the diagnostic visible in the console for bug reports.
    console.error("Thought Connections canvas crashed:", error, info.componentStack);
  }

  private handleRecover = (): void => {
    this.setState((prev) => ({ error: null, attempt: prev.attempt + 1 }));
  };

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div
          data-testid="mss-formula-error-fallback"
          role="alert"
          className="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-3 p-6 text-center text-sm"
          style={{ color: "var(--mss-ink)" }}
        >
          <p className="font-semibold">Thought Connections hit an unexpected error.</p>
          <pre
            data-testid="mss-formula-error-message"
            className="max-w-full overflow-auto whitespace-pre-wrap rounded border px-2 py-1 font-mono text-[11px]"
            style={{
              borderColor: "var(--mss-border)",
              color: "var(--mss-ink-muted)",
            }}
          >
            {this.state.error.message}
          </pre>
          <button
            type="button"
            data-testid="mss-formula-error-recover"
            onClick={this.handleRecover}
            className="mss-pill border px-3 py-1 text-xs font-semibold"
            style={{
              borderColor: "var(--mss-cta)",
              color: "var(--mss-cta)",
            }}
          >
            Recover / Reset View
          </button>
        </div>
      );
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}
