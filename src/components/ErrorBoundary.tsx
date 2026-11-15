import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  message: string | null;
}

// Evita la pantalla en blanco: si el lector falla, muestra un aviso con el
// detalle y un botón para recargar sin perder los datos locales.
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { message: error instanceof Error ? error.message : 'Error desconocido.' };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[Mo Reader] La interfaz falló.', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="crash-recovery" role="alert">
        <h1>La aplicación encontró un problema</h1>
        <p>Tus palabras, audios y progreso siguen guardados en este dispositivo. Recarga para continuar.</p>
        <pre>{this.state.message}</pre>
        <button type="button" className="primary-action" onClick={() => window.location.reload()}>Recargar</button>
      </div>
    );
  }
}