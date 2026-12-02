import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Erro inesperado na interface.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('ErrorBoundary captured error:', error, info.componentStack);
  }

  public render() {
    if (this.state.hasError) {
      let displayMsg = this.state.errorMessage;
      if (displayMsg.startsWith('{')) {
        try {
          const parsed = JSON.parse(displayMsg) as { error?: string; operationType?: string };
          if (parsed.error) {
            displayMsg = `Erro de permissão ou sincronização (${parsed.operationType || 'operação'}): ${parsed.error}`;
          }
        } catch {
          // keep original
        }
      }

      return (
        <div className="min-h-screen app-workspace-canvas flex items-center justify-center p-6 text-slate-100">
          <div className="max-w-md w-full rounded-2xl surface-card p-6 border border-rose-400/30 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-300">
              <div className="h-10 w-10 rounded-xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Algo interrompeu a exibição</h2>
                <p className="text-xs text-slate-400">Os dados salvos continuam protegidos.</p>
              </div>
            </div>
            <p className="text-xs text-slate-300 bg-[#060E23] border border-blue-500/20 rounded-xl p-3 break-words">
              {displayMsg}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] rounded-xl cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              Recarregar Plataforma
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
