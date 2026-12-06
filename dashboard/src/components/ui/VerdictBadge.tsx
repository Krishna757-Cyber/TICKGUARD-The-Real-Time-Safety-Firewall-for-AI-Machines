import { Check, SlidersHorizontal, XOctagon } from 'lucide-react';
import type { Verdict } from '@tickguard/protocol';

export interface VerdictBadgeProps {
  verdict: Verdict;
  stale?: boolean;
  size?: 'sm' | 'md';
}

const VERDICT_MAP: Record<Verdict, { label: string; classes: string; Icon: typeof Check }> = {
  allow: {
    label: 'ALLOW',
    classes:
      'border-[#00F5A0]/50 bg-[#00F5A0]/12 text-[#00F5A0] shadow-[0_0_18px_-6px_rgba(0,245,160,0.55)]',
    Icon: Check,
  },
  clamp: {
    label: 'CLAMP',
    classes:
      'border-[#FFC24B]/50 bg-[#FFC24B]/12 text-[#FFC24B] shadow-[0_0_18px_-6px_rgba(255,194,75,0.45)]',
    Icon: SlidersHorizontal,
  },
  reject: {
    label: 'REJECT',
    classes:
      'border-[#FF3B5C]/55 bg-[#FF3B5C]/15 text-[#FF6B85] shadow-[0_0_20px_-6px_rgba(255,59,92,0.55)]',
    Icon: XOctagon,
  },
};

export function VerdictBadge({ verdict, stale = false, size = 'md' }: VerdictBadgeProps) {
  const { label, classes, Icon } = VERDICT_MAP[verdict];
  const pad = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-mono font-semibold ${pad} ${
        stale ? 'border-hairline bg-surface-2 stale-value' : classes
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
