import type { ReactNode } from 'react';

export interface KbdProps {
  children: ReactNode;
  className?: string;
}

export function Kbd({ children, className = '' }: KbdProps) {
  return (
    <kbd
      className={`inline-flex min-w-[1.5rem] items-center justify-center rounded border border-hairline-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-primary shadow-inner ${className}`.trim()}
    >
      {children}
    </kbd>
  );
}
