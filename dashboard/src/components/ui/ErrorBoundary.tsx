import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  name?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unexpected widget failure',
    };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Contained within widget boundary; do not propagate to root.
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="glass-panel flex flex-col items-start gap-2.5 border-[#FF3B5C]/45 p-4"
      >
        <div className="flex items-center gap-2 text-[#FF6B85]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold">
            {this.props.name ? `${this.props.name} crashed` : 'Widget crashed'}
          </h3>
        </div>
        <p className="font-mono text-xs text-ink-secondary">{this.state.errorMessage}</p>
        <button
          type="button"
          onClick={this.handleReset}
          className="inline-flex items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink-primary hover:border-qnx"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset widget</span>
        </button>
      </div>
    );
  }
}
