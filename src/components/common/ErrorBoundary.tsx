import { Component, ErrorInfo, ReactNode } from 'react';
import { logger } from '../../utils/logger';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('Uncaught error caught by ErrorBoundary:', error, errorInfo);
    this.setState({ errorInfo });
  }

  private handleReset = () => {
    if (confirm('سيتم إعادة تحميل الصفحة — هل تريد المتابعة؟')) {
      window.location.reload();
    }
  };

  private sanitizeError(err: Error): string {
    const msg = err.message || 'خطأ غير معروف';
    return msg.length > 200 ? msg.slice(0, 200) + '...' : msg;
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[300px] flex items-center justify-center p-6" dir="rtl">
          <div className="max-w-md w-full bg-[#f8f8f6] rounded-lg border-2 border-rose-200 shadow-sm p-6 text-center space-y-4">
            <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto text-2xl font-semibold shadow-inner"></div>
            <div>
              <h3 className="text-lg font-semibold text-zinc-900">
                {this.props.fallbackTitle || 'حدث خطأ غير متوقع في هذه الشاشة'}
              </h3>
              <p className="text-xs text-zinc-500 mt-1">
                تم عزل الخطأ بأمان بواسطة نظام الحماية دون إيقاف باقي أجزاء السيستم.
              </p>
            </div>

            {this.state.error && (
              <div className="bg-[#fbfbfa] border border-zinc-200 rounded-md p-3 text-right font-mono text-[11px] text-rose-700 overflow-x-auto">
                {this.sanitizeError(this.state.error)}
              </div>
            )}

            <div className="flex gap-2 justify-center pt-2">
              <button
                onClick={this.handleReset}
                className="px-5 py-2.5 bg-zinc-800 hover:bg-zinc-900 text-zinc-100 text-xs font-bold rounded-md shadow-md transition-all"
              >
                إعادة تحميل الصفحة
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
