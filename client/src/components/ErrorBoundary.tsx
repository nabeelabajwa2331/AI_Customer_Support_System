import { AlertTriangle } from 'lucide-react';
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface State {
  failed: boolean;
}

// A rendering error shows a recovery page instead of a blank screen.
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ui] Page crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main id="main" className="error-page" tabIndex={-1}>
        <span className="empty-icon">
          <AlertTriangle size={22} aria-hidden="true" />
        </span>
        <h1>Something went wrong</h1>
        <p>This page could not be shown. Your data is safe. Reload the page, or go back to the start.</p>
        <div className="error-page-actions">
          <button type="button" className="button button-primary" onClick={() => window.location.reload()}>
            Reload page
          </button>
          <a href="/" className="button button-secondary">
            Go to home page
          </a>
        </div>
      </main>
    );
  }
}
