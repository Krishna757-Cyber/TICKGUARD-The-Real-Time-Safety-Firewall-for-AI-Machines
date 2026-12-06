import type { ReactNode } from 'react';

export interface PanelProps {
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  glow?: 'none' | 'live' | 'ok' | 'alert';
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}

export function Panel({
  title,
  subtitle,
  icon,
  actions,
  glow = 'none',
  className = '',
  children,
  ariaLabel,
}: PanelProps) {
  const glowClass =
    glow === 'live' ? 'glow-live' : glow === 'ok' ? 'glow-ok' : glow === 'alert' ? 'glow-alert' : '';

  return (
    <section
      aria-label={ariaLabel ?? title}
      className={`glass-panel p-4 ${glowClass} ${className}`.trim()}
    >
      {(title || subtitle || actions) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2.5">
          <div className="flex min-w-[140px] flex-1 items-center gap-2.5">
            {icon && (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-qnx/30 bg-qnx/10 text-qnx shadow-[0_0_16px_-4px_rgba(0,217,255,0.45)]">
                {icon}
              </div>
            )}
            <div className="min-w-0 flex-1">
              {title && (
                <h2 className="font-display text-sm font-semibold tracking-tight text-ink-primary">
                  {title}
                </h2>
              )}
              {subtitle && <p className="mt-0.5 text-xs text-ink-secondary">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
