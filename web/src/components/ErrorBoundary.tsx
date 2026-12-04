import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { ru } from '@/locales/ru';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Ловит ошибки рендера, чтобы карта не оставляла белый экран. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Структурный лог без пользовательских данных.
    console.error('[skill-tree]', {
      ts: new Date().toISOString(),
      level: 'error',
      event: 'ui.render_failure',
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="grid min-h-[60vh] place-items-center px-6">
          <div className="surface max-w-md p-8 text-center">
            <p className="eyebrow">{ru.common.error}</p>
            <h1 className="mt-3 font-display text-2xl text-parchment">{ru.errors.unknown}</h1>
            <p className="mt-2 text-sm text-muted">{ru.errors.server}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn btn-primary mt-6"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {ru.common.retry}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
