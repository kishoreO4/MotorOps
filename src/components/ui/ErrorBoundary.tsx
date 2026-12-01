import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error inside MotorOps.',
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[MotorOps ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetSession = () => {
    try {
      window.localStorage.removeItem('motorops_gsv_auth_user');
    } catch {
      // ignore storage failure in restricted WebViews
    }
    window.location.reload();
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="gsv-bg-gradient flex min-h-[100dvh] items-center justify-center p-4 text-[#26343A]">
        <div className="w-full max-w-md rounded-xl border border-[#DCE5DA] bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2.5 text-[#C82820]">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h1 className="text-base font-semibold text-[#26343A]">
              Application Recovery Guard
            </h1>
          </div>
          <p className="mt-2 text-xs text-[#55625C]">
            MotorOps caught a runtime error before crashing the window or WebView:
          </p>
          <p className="mt-2 rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 font-mono text-[11px] text-[#A82019]">
            {this.state.message}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#3F8220] bg-[#4E9B2A] px-3.5 text-xs font-medium text-white hover:bg-[#408122]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reload App
            </button>
            <button
              type="button"
              onClick={this.handleResetSession}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D4DFD5] bg-white px-3.5 text-xs font-medium text-[#26343A] hover:bg-[#F5FAF3]"
            >
              Clear Session &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
