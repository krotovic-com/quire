import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 32, maxWidth: 560, margin: '0 auto' }} className="stack">
        <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
        <div className="error">{this.state.error.message}</div>
        <div className="row">
          <button className="btn" onClick={() => history.back()}>Go back</button>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
