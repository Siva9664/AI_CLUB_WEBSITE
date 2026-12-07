import { Component } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';

/**
 * Catches errors thrown while rendering its children (including a lazy chunk that fails to load) so one
 * broken part does not blank the whole application. `fallback` is an element or a function of the error.
 * Changing `resetKey` (for example the current path) clears the error, so navigating away recovers.
 */
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error, info) {
    this.props.onError?.(error, info);
    if (import.meta.env.MODE !== 'test') console.error('Render error caught by boundary:', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { fallback } = this.props;
    return typeof fallback === 'function' ? fallback(error) : (fallback ?? null);
  }
}

/** Full-page fallback used around the routes: explains what happened and offers a reload. */
export function PageCrash({ reload = () => window.location.reload() }) {
  return <main className="grid min-h-[60svh] place-items-center px-4 py-16">
    <div className="ui-state ui-state--error max-w-md" role="alert">
      <span className="ui-state__icon" aria-hidden="true"><TriangleAlert size={22} /></span>
      <h1 className="text-xl font-semibold">This page could not be displayed</h1>
      <p>Something went wrong while loading it. Reloading usually fixes this; your saved work is not affected.</p>
      <button type="button" className="ui-btn ui-btn--sm" onClick={reload}><RefreshCw size={15} aria-hidden="true" /><span>Reload</span></button>
    </div>
  </main>;
}
