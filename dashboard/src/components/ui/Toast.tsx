import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X, XOctagon } from 'lucide-react';
import { useTickguardStore, type ToastItem } from '../../store/useTickguardStore.js';

const KIND_STYLES: Record<ToastItem['kind'], { border: string; iconColor: string; Icon: typeof Info }> = {
  info: { border: 'border-qnx/45', iconColor: 'text-qnx', Icon: Info },
  success: { border: 'border-[#34F5A1]/45', iconColor: 'text-[#34F5A1]', Icon: CheckCircle2 },
  warn: { border: 'border-[#FFC24B]/50', iconColor: 'text-[#FFC24B]', Icon: AlertCircle },
  danger: { border: 'border-[#FF3B5C]/60 glow-alert animate-pulse-once', iconColor: 'text-[#FF6B85]', Icon: XOctagon },
};

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(item.id), 4500);
    return () => window.clearTimeout(timer);
  }, [item.id, onDismiss]);

  const { border, iconColor, Icon } = KIND_STYLES[item.kind];

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      role={item.kind === 'danger' ? 'alert' : 'status'}
      className={`glass-panel pointer-events-auto flex w-80 items-start gap-2.5 p-3 ${border}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-ink-primary">{item.title}</p>
        {item.detail && <p className="mt-0.5 text-xs text-ink-secondary">{item.detail}</p>}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label={`Dismiss ${item.title}`}
        className="rounded p-1 text-ink-secondary hover:bg-surface-2 hover:text-ink-primary"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </motion.div>
  );
}

export function ToastViewport() {
  const toasts = useTickguardStore((s) => s.toasts);
  const dismissToast = useTickguardStore((s) => s.dismissToast);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismissToast} />
        ))}
      </AnimatePresence>
    </div>
  );
}
