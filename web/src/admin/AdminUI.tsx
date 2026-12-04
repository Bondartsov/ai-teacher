import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, Loader2, RotateCcw } from 'lucide-react';
import { ru } from '@/locales/ru';
import { errorMessage } from '@/lib/api';
import type { BranchStatus } from '@/lib/types';

export function AdminPageHeader({
  title,
  lead,
  actions,
}: {
  title: string;
  lead?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl tracking-tight text-parchment sm:text-3xl">{title}</h1>
        {lead ? <p className="mt-1 max-w-2xl text-sm text-muted">{lead}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function AdminPanel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`surface p-4 sm:p-5 ${className}`}>{children}</div>;
}

export function AdminLoading({ label = ru.common.loading }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </div>
  );
}

export function AdminError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-bad/30 bg-bad/8 p-4 text-sm text-bad" role="alert">
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        {ru.common.error}
      </p>
      <p className="mt-1 text-xs text-bad/80">{errorMessage(error)}</p>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="btn btn-sm mt-3 border-bad/30 text-bad">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {ru.common.retry}
        </button>
      ) : null}
    </div>
  );
}

export function AdminEmpty({ text = ru.common.empty }: { text?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-faint">
      <Inbox className="h-6 w-6" aria-hidden="true" />
      {text}
    </div>
  );
}

const STATUS_CLASS: Record<BranchStatus, string> = {
  draft: 'border-warn/30 text-warn',
  published: 'border-good/30 text-good',
  soon: 'border-faint/30 text-faint',
};

export function StatusBadge({ status }: { status: BranchStatus }) {
  return <span className={`chip ${STATUS_CLASS[status]}`}>{ru.status[status]}</span>;
}

export function Field({
  label,
  hint,
  required,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="field">
      <label className="label" htmlFor={htmlFor}>
        {label}
        {required ? <span className="ml-1 text-bad" aria-label={ru.a11y.requiredMark}>*</span> : null}
      </label>
      {children}
      {hint ? <p className="text-[11px] leading-4 text-faint">{hint}</p> : null}
    </div>
  );
}
