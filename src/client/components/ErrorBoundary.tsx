import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected runtime error.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Terminal ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#111826] border border-[#1F2A3F] rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-[#EF4444]">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-base font-semibold tracking-tight">Terminal Error</h1>
            </div>
            <p className="text-sm text-[#94A3B8] font-mono break-words whitespace-pre-wrap">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-[#161F31] hover:bg-[#1F2A3F] border border-[#2B3954] rounded text-[#F1F5F9] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reload Terminal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
