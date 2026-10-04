import type { Pulse } from "@rishav-bhardwaz/pulse-core";
import { captureError } from "@rishav-bhardwaz/pulse-errors";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { usePulse } from "./context.js";

export interface ErrorBoundaryProps {
  fallback: ReactNode | ((props: { error: unknown; reset: () => void }) => ReactNode);
  /** When any of these change, the boundary resets (e.g. the route, the record id). */
  resetKeys?: readonly unknown[];
  /** Where this boundary sits, reported with the error: "checkout", "sidebar". */
  name?: string;
  onError?: (error: unknown, info: ErrorInfo) => void;
  children: ReactNode;
}

interface State {
  error: unknown;
  keys: readonly unknown[] | undefined;
}

class Boundary extends Component<ErrorBoundaryProps & { pulse: Pulse | null }, State> {
  override state: State = { error: null, keys: this.props.resetKeys };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error("thrown: null") };
  }

  static getDerivedStateFromProps(props: ErrorBoundaryProps, state: State): Partial<State> | null {
    if (state.error !== null && changed(state.keys, props.resetKeys))
      return { error: null, keys: props.resetKeys };
    if (state.keys !== props.resetKeys) return { keys: props.resetKeys };
    return null;
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (this.props.pulse) {
      const componentStack = `${this.props.name ? `boundary: ${this.props.name}\n` : ""}${info.componentStack ?? ""}`;
      captureError(this.props.pulse, error, { source: "boundary", componentStack });
    }
    this.props.onError?.(error, info);
  }

  reset = () => this.setState({ error: null });

  override render() {
    if (this.state.error === null) return this.props.children;
    const { fallback } = this.props;
    return typeof fallback === "function"
      ? fallback({ error: this.state.error, reset: this.reset })
      : fallback;
  }
}

function changed(a: readonly unknown[] = [], b: readonly unknown[] = []): boolean {
  return a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
}

/**
 * Catches render errors in its subtree, reports them once with the component
 * stack, and shows a fallback that can reset - by button or by `resetKeys`.
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  const pulse = usePulse();
  return <Boundary {...props} pulse={pulse} />;
}
