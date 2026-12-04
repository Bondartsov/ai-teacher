import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, RotateCcw } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminResetProgress, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel } from './AdminUI';
import { ADMIN_KEYS, useAdminProgress } from './hooks';

/** Просмотр сохранённых прогрессов и сброс (для тестов админкой). */
export function ProgressAdmin() {
  const progress = useAdminProgress();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const [expanded, setExpanded] = useState<string | null>(null);

  const reset = useMutation({
    mutationFn: () => adminResetProgress(),
    onSuccess: () => {
      pushToast({ title: ru.admin.progress.resetDone, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.progress });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
    onError: (error) => {
      pushToast({ title: ru.toasts.adminError, description: errorMessage(error), tone: 'error' });
    },
  });

  if (progress.isLoading) return <AdminLoading />;
  if (progress.isError) return <AdminError error={progress.error} onRetry={() => void progress.refetch()} />;

  const records = progress.data ?? [];

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.progress.title}
        lead={ru.admin.progress.lead}
        actions={
          <button
            type="button"
            className="btn btn-sm border-bad/30 text-bad"
            disabled={reset.isPending}
            onClick={() => {
              if (window.confirm(ru.admin.progress.resetConfirm)) reset.mutate();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.progress.reset}
          </button>
        }
      />

      <AdminPanel>
        <p className="mb-4 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-faint">
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          {ru.admin.progress.records(records.length)}
        </p>

        {records.length === 0 ? <AdminEmpty text={ru.admin.progress.empty} /> : null}

        <div className="space-y-3">
          {records.map((record) => {
            const isOpen = expanded === record.id;
            return (
              <div key={record.id} className="rounded-xl border border-[color:var(--line)] bg-ink-900/40 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-xs text-parchment">{record.user}</span>
                  <span className="chip">{ru.admin.progress.completed}: {record.progress.completedNodes.length}</span>
                  <span className="chip">{ru.admin.progress.quizzes}: {Object.keys(record.progress.quizPassed).length}</span>
                  <span className="chip">{ru.admin.progress.notes}: {Object.keys(record.progress.notes).length}</span>
                  <span className="ml-auto font-mono text-[10px] text-faint">
                    {ru.admin.progress.lastVisit}: {formatDateTime(record.updatedAt ?? record.progress.lastVisit)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : record.id)}
                  >
                    {ru.admin.progress.details}
                  </button>
                </div>
                {isOpen ? (
                  <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-ink-950 p-3 font-mono text-[10px] leading-4 text-muted">
                    {JSON.stringify(record.progress, null, 2)}
                  </pre>
                ) : null}
              </div>
            );
          })}
        </div>
      </AdminPanel>
    </div>
  );
}
