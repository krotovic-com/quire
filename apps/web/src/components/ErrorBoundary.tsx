import { Component, type ReactNode } from 'react';
import { I18nCtx } from '../lib/i18n';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  static contextType = I18nCtx;
  declare context: React.ContextType<typeof I18nCtx>;
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const { t } = this.context;
    return (
      <div style={{ padding: 32, maxWidth: 560, margin: '0 auto' }} className="stack">
        <h1 style={{ fontSize: 22 }}>{t('error.boundaryTitle')}</h1>
        <div className="error">{this.state.error.message}</div>
        <div className="row">
          <button className="btn" onClick={() => history.back()}>{t('common.goBack')}</button>
          <button className="btn primary" onClick={() => location.reload()}>{t('common.reload')}</button>
        </div>
      </div>
    );
  }
}
