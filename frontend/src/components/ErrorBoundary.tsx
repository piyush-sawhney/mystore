import { TriangleAlert } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence: a render error shows a friendly recovery screen
 * instead of a blank page. "Try again" re-renders the tree; the boundary
 * catches the same error again if it is persistent.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-6 text-center">
        <div className="w-full max-w-sm">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-danger-50 text-danger-700">
            <TriangleAlert className="h-6 w-6" />
          </div>
          <h1 className="spatial-title text-xl font-semibold">Something went wrong</h1>
          <p className="mt-2 text-[15px] text-ink-secondary">
            {this.state.error.message
              ? `${this.state.error.message} `
              : ""}
            Your data is safe. Try again, or go back to the home screen.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <button
              onClick={() => this.setState({ error: null })}
              className="inline-flex h-11 items-center justify-center spatial-key spatial-key-primary rounded-xl font-medium text-ink-inverse hover:bg-brand-700"
            >
              Try again
            </button>
            <a
              href="/app"
              className="spatial-key spatial-key-secondary inline-flex h-11 items-center justify-center rounded-xl border border-border-strong bg-surface font-medium text-ink-primary hover:bg-surface-hover"
            >
              Go to Home
            </a>
          </div>
          {import.meta.env.DEV ? (
            <pre className="mt-6 max-h-40 overflow-auto spatial-inset rounded-xl p-3 text-left text-xs text-danger-700">
              {this.state.error.message}
            </pre>
          ) : null}
        </div>
      </div>
    );
  }
}
