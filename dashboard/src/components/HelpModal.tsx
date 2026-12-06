import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { Kbd } from './ui/index.js';

export interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; action: string }> = [
  { keys: ['1'], action: 'Navigate to Mission Control' },
  { keys: ['2'], action: 'Navigate to Temporal Analytics' },
  { keys: ['3'], action: 'Navigate to Chaos Lab' },
  { keys: ['4'], action: 'Navigate to Incident Replay' },
  { keys: ['5'], action: 'Navigate to Evidence Vault' },
  { keys: ['6'], action: 'Navigate to QNX Proof' },
  { keys: ['Space'], action: 'Pause / resume FROZEN VIEW (recording continues)' },
  { keys: ['?'], action: 'Toggle this keyboard shortcuts overlay' },
  { keys: ['Esc'], action: 'Close overlay' },
];

export function HelpModal({ open, onClose }: HelpModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-void/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-panel w-full max-w-md border-hairline-strong p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-hairline pb-3">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-qnx" aria-hidden="true" />
            <h2 id="shortcuts-heading" className="font-display text-base font-semibold text-ink-primary">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="rounded p-1 text-ink-secondary hover:bg-surface-2 hover:text-ink-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="space-y-2.5">
          {SHORTCUTS.map((row) => (
            <li key={row.action} className="flex items-center justify-between gap-4 text-xs">
              <span className="text-ink-secondary">{row.action}</span>
              <span className="flex items-center gap-1">
                {row.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>

        <p className="mt-4 border-t border-hairline pt-3 text-[11px] text-ink-secondary">
          Color authority rule: <span className="font-semibold text-ai">Violet</span> = AI proposed ·{' '}
          <span className="font-semibold text-qnx">Cyan</span> = QNX decided.
        </p>
      </div>
    </div>
  );
}
