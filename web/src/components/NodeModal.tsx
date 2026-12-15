import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion, type MotionStyle } from 'framer-motion';
import { ru } from '@/locales/ru';

export interface NodeModalTab {
  id: string;
  label: string;
}

export interface NodeModalProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  meta?: ReactNode;
  tabs?: readonly NodeModalTab[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
  footer?: ReactNode;
  onClose: () => void;
  /** Цвет ветви для тонкой подсветки; не логируется. */
  color?: string;
  children: ReactNode;
}

/* ─────────────────────────────────────────────────────────────
   Логирование (по образцу web/src/lib/api.ts)
   ───────────────────────────────────────────────────────────── */

type LogLevel = 'debug' | 'warn';
type LogContext = Record<string, unknown>;

const LOG_PREFIX = '[skill-tree]';

/** Структурный лог. Не принимает заголовок, контент узла, заметки и токены. */
function log(level: LogLevel, event: string, context: LogContext = {}): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...context,
  };
  if (level === 'warn') console.warn(LOG_PREFIX, record);
  else console.debug(LOG_PREFIX, record);
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isFocusable(element: HTMLElement): boolean {
  if (element.getAttribute('aria-hidden') === 'true') return false;
  if (element.hasAttribute('disabled')) return false;
  if (element.tabIndex < 0) return false;
  return element.getClientRects().length > 0 || element === document.activeElement;
}

/**
 * DS-лист узла: затемнение, карточка по центру, шапка с eyebrow/заголовком,
 * вкладки, прокручиваемое тело и футер. Поведение overlay и доступность — здесь.
 */
export function NodeModal({
  open,
  title,
  eyebrow,
  meta,
  tabs,
  activeTab,
  onTabChange,
  footer,
  onClose,
  color,
  children,
}: NodeModalProps): JSX.Element {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const previousOverflowRef = useRef<string | null>(null);
  const hasOpenedRef = useRef(false);
  const reduceMotion = useReducedMotion() === true;

  const requestClose = useCallback(
    (reason: 'escape' | 'backdrop' | 'button') => {
      log('debug', 'nodeModal.close_request', { reason });
      onClose();
    },
    [onClose],
  );

  useEffect(() => {
    if (open) {
      if (!hasOpenedRef.current) {
        const active = document.activeElement;
        previousFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      }
      hasOpenedRef.current = true;
      previousOverflowRef.current = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      log('debug', 'nodeModal.open', { layout: 'centered' });

      const frame = window.requestAnimationFrame(() => {
        if (closeRef.current) closeRef.current.focus();
        else sheetRef.current?.focus();
      });
      return () => {
        window.cancelAnimationFrame(frame);
        if (previousOverflowRef.current !== null) {
          document.body.style.overflow = previousOverflowRef.current;
          previousOverflowRef.current = null;
        }
      };
    }

    if (!hasOpenedRef.current) return;
    hasOpenedRef.current = false;
    log('debug', 'nodeModal.close');

    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (!previous) return;

    try {
      if (!previous.isConnected) {
        log('warn', 'nodeModal.focus_restore_failed', { reason: 'target_detached' });
        return;
      }
      previous.focus();
      if (document.activeElement !== previous) {
        log('warn', 'nodeModal.focus_restore_failed', { reason: 'target_not_focused' });
      }
    } catch {
      log('warn', 'nodeModal.focus_restore_failed', { reason: 'focus_threw' });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose('escape');
        return;
      }
      if (event.key !== 'Tab') return;

      const sheet = sheetRef.current;
      if (!sheet) return;
      const focusable = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusable);
      const active = document.activeElement;

      if (focusable.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      if (event.shiftKey) {
        if (active === first || !sheet.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !sheet.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, requestClose]);

  // Фолбэк --branch-color — CSS-переменная: тема применяется в момент paint, без переоткрытия.
  const panelId = activeTab ? `node-panel-${activeTab}` : undefined;
  const activeTabId = activeTab ? `node-tab-${activeTab}` : undefined;

  return createPortal(
    <div className="meridian">
      <AnimatePresence>
        {open ? (
          <motion.div
            className="overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reduceMotion ? 0 : 0.2 } }}
            exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.16 } }}
            onClick={(event) => {
              if (event.target === event.currentTarget) requestClose('backdrop');
            }}
          >
            <motion.div
              ref={sheetRef}
              className="node-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="node-modal-title"
              tabIndex={-1}
              style={{ '--branch-color': color ?? 'var(--ds-accent)' } as MotionStyle}
              initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 8, scale: 0.99 }}
              animate={{
                opacity: 1,
                y: 0,
                scale: 1,
                transition: { duration: reduceMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 6, scale: 0.995, transition: { duration: 0.16 } }
              }
            >
              <div className="modal-head">
                <div className="modal-top">
                  <span className="eyebrow">{eyebrow}</span>
                  <button
                    ref={closeRef}
                    type="button"
                    className="icon-btn"
                    onClick={() => requestClose('button')}
                    aria-label={ru.a11y.closeOverlay}
                  >
                    ×
                  </button>
                </div>
                <h3 className="modal-title" id="node-modal-title">
                  {title}
                </h3>
                {meta ? <div className="modal-meta">{meta}</div> : null}
                {tabs && tabs.length > 0 ? (
                  <div className="tabs" role="tablist" aria-label={ru.a11y.modalTitle}>
                    {tabs.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        className="tab"
                        role="tab"
                        id={`node-tab-${tab.id}`}
                        aria-selected={activeTab === tab.id}
                        aria-controls={activeTab === tab.id ? panelId : undefined}
                        onClick={() => onTabChange?.(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div
                className="modal-body"
                role={tabs && tabs.length > 0 ? 'tabpanel' : undefined}
                id={panelId}
                aria-labelledby={activeTabId}
              >
                {children}
              </div>

              {footer ? <div className="modal-foot">{footer}</div> : null}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
