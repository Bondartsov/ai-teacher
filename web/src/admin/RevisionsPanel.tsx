import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminRestoreRevision, adminRevisions, clearNodeCache, errorMessage } from '@/lib/api';
import type { NodeDetail } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminEmpty, AdminLoading } from './AdminUI';
import { changedNodeFieldNames, formatDraftTime, nodeDetailToInput } from './nodeDraft';

interface RevisionsPanelProps {
  nodeId: string;
  /** Версия, которую видит редактор: с ней проверяется откат (409 при устарелости). */
  expectedVersion: number;
  onRestored: (node: NodeDetail) => void;
}

/**
 * История правок узла (T6.3).
 *
 * Откат не стирает ревизии: сервер применяет старый снимок как новую мутацию
 * и дописывает ревизию reason='restore'. Пока пользователь не подтвердил,
 * сеть не трогается.
 */
export function RevisionsPanel({ nodeId, expectedVersion, onRestored }: RevisionsPanelProps) {
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);

  const revisions = useQuery({
    queryKey: ['admin', 'revisions', nodeId],
    queryFn: ({ signal }) => adminRevisions(nodeId, signal),
    enabled: Boolean(nodeId),
    retry: false,
  });

  const restore = useMutation({
    mutationFn: (version: number) => adminRestoreRevision(nodeId, version, expectedVersion),
    onSuccess: (saved) => {
      clearNodeCache(nodeId);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'revisions', nodeId] });
      void queryClient.invalidateQueries({ queryKey: ['node', nodeId] });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      pushToast({ title: ru.admin.revisions.restored, tone: 'success' });
      onRestored(saved);
    },
    onError: (mutationError) => {
      const description = errorMessage(mutationError);
      pushToast({ title: ru.admin.revisions.error, description, tone: 'error' });
    },
  });

  if (revisions.isLoading) return <AdminLoading />;
  if (revisions.isError) return <p className="text-xs text-bad">{errorMessage(revisions.error)}</p>;

  const items = revisions.data ?? [];
  if (items.length === 0) return <AdminEmpty text={ru.admin.revisions.empty} />;

  return (
    <div>
      <h2 className="font-display text-lg text-parchment">{ru.admin.revisions.title}</h2>
      <p className="mt-1 text-[11px] leading-4 text-faint">{ru.admin.revisions.hint}</p>

      <div className="mt-3 space-y-2">
        {items.map((revision, index) => {
          const previous = items[index + 1];
          const fields = previous
            ? changedNodeFieldNames(nodeDetailToInput(previous.snapshot), nodeDetailToInput(revision.snapshot))
            : [];
          const isCurrent = revision.version === expectedVersion;
          return (
            <div
              key={revision.version}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-[color:var(--line)] bg-ink-900/40 px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[11px] text-brass">
                  v{revision.version} · {formatDraftTime(revision.changedAt)}
                  {revision.reason ? ` · ${revision.reason}` : ''}
                  {isCurrent ? ` · ${ru.admin.revisions.current}` : ''}
                </p>
                <p className="mt-0.5 text-[11px] text-faint">
                  {!previous
                    ? ru.admin.revisions.initial
                    : fields.length > 0
                      ? ru.admin.revisions.changed(fields.join(', '))
                      : ru.admin.revisions.noChanges}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={isCurrent || restore.isPending}
                onClick={() => {
                  if (!window.confirm(ru.admin.revisions.restoreConfirm(revision.version))) return;
                  restore.mutate(revision.version);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.admin.revisions.restore}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
