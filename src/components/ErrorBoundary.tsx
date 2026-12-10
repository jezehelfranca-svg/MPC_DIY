import React from 'react';
import { AlertTriangle, Download, RefreshCw, RotateCcw } from 'lucide-react';
import { mpcAudio } from '../engine/audioEngine';

export type ErrorBoundaryVariant = 'screen' | 'app';

interface ErrorBoundaryProps {
  /** `screen`: recoverable fallback inside the LCD. `app`: full-page crash screen. */
  variant: ErrorBoundaryVariant;
  children: React.ReactNode;
  /** Human-readable area name shown in the screen fallback (e.g. "Sequencer"). */
  label?: string;
  /** Top-level only: downloads an emergency `.mpc.json` backup of the last known project. */
  onEmergencyExport?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
  showDetails: boolean;
  exportStatus: 'idle' | 'done' | 'failed';
}

const INITIAL_STATE: ErrorBoundaryState = {
  error: null,
  componentStack: null,
  showDetails: false,
  exportStatus: 'idle',
};

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(typeof value === 'string' ? value : 'Unknown render error');
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = INITIAL_STATE;

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { error: toError(error) };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    // A crashed UI must never leave notes ringing or the sequencer's voices hanging.
    try {
      mpcAudio.stopAll();
    } catch (_) {
      // the audio engine itself may be the thing that failed
    }
    this.setState({ componentStack: info.componentStack ?? null });
    console.error(`[ErrorBoundary:${this.props.variant}]`, error, info.componentStack);
  }

  private recover = () => {
    this.setState(INITIAL_STATE);
  };

  private toggleDetails = () => {
    this.setState((s) => ({ showDetails: !s.showDetails }));
  };

  private exportBackup = () => {
    try {
      this.props.onEmergencyExport?.();
      this.setState({ exportStatus: 'done' });
    } catch (err) {
      console.error('[ErrorBoundary] emergency export failed', err);
      this.setState({ exportStatus: 'failed' });
    }
  };

  private renderDetails() {
    const { error, componentStack, showDetails } = this.state;
    if (!error) return null;
    return (
      <div className="w-full">
        <button
          type="button"
          onClick={this.toggleDetails}
          aria-expanded={showDetails}
          className="text-[11px] font-mono text-[#8d98ae] hover:text-white underline underline-offset-2 cursor-pointer"
        >
          {showDetails ? 'Hide details' : 'Show details'}
        </button>
        {showDetails && (
          <pre className="mt-2 max-h-56 overflow-auto rounded border border-[#2d3548] bg-[#090b10] p-2 text-left text-[10px] leading-relaxed text-rose-200 whitespace-pre-wrap break-words">
            {`${error.name}: ${error.message}`}
            {error.stack ? `\n\n${error.stack}` : ''}
            {componentStack ? `\n\nComponent stack:${componentStack}` : ''}
          </pre>
        )}
      </div>
    );
  }

  render() {
    const { error, exportStatus } = this.state;
    const { variant, children, label, onEmergencyExport } = this.props;
    if (!error) return children;

    if (variant === 'screen') {
      return (
        <div
          role="alert"
          className="flex-1 min-h-[220px] flex flex-col items-center justify-center gap-3 rounded-md border border-rose-500/40 bg-[#1a1016] p-5 text-center"
        >
          <AlertTriangle className="w-6 h-6 text-rose-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-rose-100">
              {label ? `${label} hit an error` : 'This screen hit an error'}
            </p>
            <p className="mt-1 text-xs text-[#b4bfd3]">
              Audio was stopped. Your project is untouched; pads, transport and other screens keep working.
            </p>
          </div>
          <button
            type="button"
            onClick={this.recover}
            className="px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Recover Screen
          </button>
          {this.renderDetails()}
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="min-h-screen flex items-center justify-center bg-[#0b0d12] p-6 text-[#e8ecf4]"
      >
        <div className="w-full max-w-lg flex flex-col items-center gap-4 rounded-lg border border-rose-500/40 bg-[#131722] p-6 text-center shadow-2xl">
          <AlertTriangle className="w-8 h-8 text-rose-400" aria-hidden="true" />
          <div>
            <h1 className="text-lg font-bold text-white">MPC Key Studio crashed</h1>
            <p className="mt-1 text-sm text-[#b4bfd3]">
              All audio was stopped. Download an emergency backup of your last project state before reloading.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.exportBackup}
              disabled={!onEmergencyExport}
              className="px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Emergency Backup (.mpc.json)
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reload Studio
            </button>
          </div>
          {exportStatus === 'done' && (
            <p role="status" className="text-xs text-emerald-300">
              Backup downloaded. Load it with "Load .mpc.json" after reloading.
            </p>
          )}
          {exportStatus === 'failed' && (
            <p role="status" className="text-xs text-rose-300">
              The backup could not be created. Your autosave may still restore on reload.
            </p>
          )}
          {this.renderDetails()}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
