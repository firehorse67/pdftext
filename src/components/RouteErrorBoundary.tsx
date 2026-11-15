import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface RouteErrorBoundaryProps {
  children: ReactNode;
  /** Changing this (e.g. the route path) clears a previous error so navigation recovers. */
  resetKey: string;
}

interface RouteErrorBoundaryState {
  error: Error | null;
  resetKey: string;
}

const CHUNK_LOAD_ERROR =
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch/i;

/**
 * Catches failures while loading or rendering a tool page, so a tool that can't load
 * (offline before it was ever opened, or after an app rebuild) shows a message instead
 * of unmounting the whole app to a blank window.
 */
export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState,
  ): Partial<RouteErrorBoundaryState> | null {
    // Navigating to another route clears a previous error.
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Tool page failed to load or render', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isChunkError = CHUNK_LOAD_ERROR.test(error.message);
    return (
      <div className="mx-auto flex min-h-[50vh] max-w-lg flex-col items-center justify-center px-6 text-center">
        <AlertTriangle className="h-8 w-8 text-amber-500" />
        <h2 className="mt-3 text-lg font-bold text-slate-900">
          {isChunkError ? "This tool couldn't load" : 'Something went wrong in this tool'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          {isChunkError
            ? 'You may be offline, or PDF Tools was updated since this window opened. Reloading usually fixes it.'
            : error.message}
        </p>
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"
          >
            <RotateCw className="h-4 w-4" />
            Reload
          </button>
          <a
            href="/"
            className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            All tools
          </a>
        </div>
      </div>
    );
  }
}
