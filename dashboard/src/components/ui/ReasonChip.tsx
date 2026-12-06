import { useId, useState } from 'react';
import { Info } from 'lucide-react';
import { REASON_TEXT, type Reason } from '@tickguard/protocol';

export interface ReasonChipProps {
  reason: Reason;
}

export function ReasonChip({ reason }: ReasonChipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const explanation = REASON_TEXT[reason];

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-xs text-ink-primary transition-colors hover:border-hairline-strong"
      >
        <span>{reason}</span>
        <Info className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute bottom-full left-0 z-50 mb-2 w-72 rounded-lg border border-hairline-strong bg-surface-2 p-2.5 text-left text-xs leading-relaxed text-ink-primary shadow-xl"
        >
          {explanation}
        </span>
      )}
    </span>
  );
}
