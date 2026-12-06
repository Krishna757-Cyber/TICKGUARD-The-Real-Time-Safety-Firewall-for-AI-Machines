import { AlertTriangle, CheckCircle2, HelpCircle, OctagonAlert, ShieldAlert } from 'lucide-react';
import type { Mode } from '@tickguard/protocol';

export interface ModePillProps {
  mode: Mode | null | undefined;
  stale?: boolean;
  size?: 'sm' | 'md';
}

interface ModeStyle {
  label: string;
  classes: string;
  Icon: typeof CheckCircle2;
  pulse: boolean;
}

const MODE_MAP: Record<Mode, ModeStyle> = {
  NORMAL: {
    label: 'NORMAL',
    classes:
      'border-[#00F5A0]/50 bg-[#00F5A0]/12 text-[#00F5A0] shadow-[0_0_16px_-6px_rgba(0,245,160,0.55)]',
    Icon: CheckCircle2,
    pulse: false,
  },
  CAUTION: {
    label: 'CAUTION',
    classes: 'border-[#FFC24B]/50 bg-[#FFC24B]/12 text-[#FFC24B]',
    Icon: AlertTriangle,
    pulse: false,
  },
  RESTRICTED: {
    label: 'RESTRICTED',
    classes: 'border-[#FF8A3D]/55 bg-[#FF8A3D]/14 text-[#FF8A3D]',
    Icon: ShieldAlert,
    pulse: true,
  },
  PROTECTIVE_STOP: {
    label: 'PROTECTIVE_STOP',
    classes:
      'border-[#FF3B5C]/60 bg-[#FF3B5C]/16 text-[#FF6B85] shadow-[0_0_18px_-6px_rgba(255,59,92,0.55)]',
    Icon: OctagonAlert,
    pulse: true,
  },
};

export function ModePill({ mode, stale = false, size = 'md' }: ModePillProps) {
  const pad = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';

  if (!mode) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface-2 font-mono font-medium text-ink-secondary ${pad}`}
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>—</span>
      </span>
    );
  }

  const style = MODE_MAP[mode];
  const Icon = style.Icon;

  if (stale) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface-2 font-mono font-medium stale-value ${pad}`}
        title={`${style.label} (stale)`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{style.label}</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-mono font-semibold tracking-tight ${pad} ${style.classes} ${
        style.pulse ? 'animate-pulse-once' : ''
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{style.label}</span>
    </span>
  );
}
