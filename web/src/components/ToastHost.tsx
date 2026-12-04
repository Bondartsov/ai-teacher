import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';

const TONE_ICON = {
  info: Info,
  success: CheckCircle2,
  error: TriangleAlert,
} as const;

const TONE_CLASS = {
  info: 'text-brass',
  success: 'text-good',
  error: 'text-bad',
} as const;

export function ToastHost() {
  const toasts = useAppStore((state) => state.toasts);
  const dismissToast = useAppStore((state) => state.dismissToast);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-6 sm:items-end"
      aria-live="polite"
      aria-atomic="false"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon = TONE_ICON[toast.tone];
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="toast"
              role={toast.tone === 'error' ? 'alert' : 'status'}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONE_CLASS[toast.tone]}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-parchment">{toast.title}</p>
                {toast.description ? <p className="mt-0.5 text-xs leading-5 text-muted">{toast.description}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="rounded-md p-1 text-faint transition-colors hover:bg-ink-700 hover:text-parchment"
                aria-label={ru.common.close}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
