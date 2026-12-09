import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado ao renderizar a interface.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('INCONCHAT ErrorBoundary:', error, info);
  }

  handleRecover = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore cleanup errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#F2F2F7] px-6 text-center text-black dark:bg-black dark:text-white">
          <div className="w-full max-w-sm rounded-3xl border border-black/10 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#1C1C1E]">
            <h1 className="text-lg font-bold tracking-tight">Algo deu errado no INCONCHAT</h1>
            <p className="mt-2 text-xs leading-relaxed text-[#636366] dark:text-[#98989F]">
              Ocorreu uma falha temporária ao carregar a tela. Toque abaixo para limpar o cache local e recarregar.
            </p>
            {this.state.errorMessage && (
              <p className="mt-3 rounded-xl bg-black/5 px-3 py-2 text-[11px] text-[#FF3B30] dark:bg-white/5 dark:text-[#FF453A]">
                {this.state.errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleRecover}
              className="mt-4 min-h-[44px] w-full rounded-2xl bg-black text-sm font-semibold text-white transition-transform active:scale-95 dark:bg-white dark:text-black"
            >
              Recarregar aplicativo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

try {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    registerSW({
      immediate: true,
      onRegisterError: () => {
        // Ignore service worker registration errors
      },
    });
  }
} catch {
  // Ignore PWA registration failures
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}
