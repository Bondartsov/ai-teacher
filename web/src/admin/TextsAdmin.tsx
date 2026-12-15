import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBeforeUnload } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, FileText } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminBatchText, errorMessage } from '@/lib/api';
import type { BatchTextFields, BatchTextInput, NodeDetail } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel } from './AdminUI';
import { confirmLeaveDirty, setDirty } from './dirtyGuard';
import { useAdminNodes } from './hooks';

/** Локальная копия редактируемых полей: версия берётся от серверного снимка. */
interface Draft {
  id: string;
  title: string;
  summary: string;
  contentMd: string;
  version: number;
}

const BATCH_LIMIT = 50;

function toDraft(node: NodeDetail): Draft {
  return {
    id: node.id,
    title: node.title,
    summary: node.summary ?? '',
    contentMd: node.contentMd,
    version: node.version,
  };
}

/** Первая непустая строка markdown — компактное превью в таблице. */
function firstLine(markdown: string): string {
  const line = markdown.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return line || '—';
}

/**
 * Массовый inline-редактор текстов (T5.1).
 *
 * Все изменения уходят одним батчем: сервер проверяет версию каждой строки и
 * применяет пачку в одной транзакции. Пока пользователь не подтвердил, сеть
 * не трогается; при конфликте локальный ввод остаётся на месте.
 */
export function TextsAdmin() {
  const nodes = useAdminNodes();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const serverSnapshotRef = useRef<Map<string, NodeDetail>>(new Map());

  useEffect(() => {
    if (!nodes.data) return;
    const list = nodes.data;
    setDrafts((previous) => {
      const next: Record<string, Draft> = {};
      for (const node of list) {
        const previousServer = serverSnapshotRef.current.get(node.id);
        const current = previous[node.id];
        const dirty = Boolean(
          current &&
            previousServer &&
            (current.title !== previousServer.title ||
              current.summary !== (previousServer.summary ?? '') ||
              current.contentMd !== previousServer.contentMd),
        );
        // Несохранённый локальный ввод переживает фоновый refetch списка.
        next[node.id] = dirty && current ? current : toDraft(node);
      }
      return next;
    });
    serverSnapshotRef.current = new Map(list.map((node) => [node.id, node]));
  }, [nodes.data]);

  const originals = useMemo(
    () => new Map((nodes.data ?? []).map((node) => [node.id, node])),
    [nodes.data],
  );

  /** Только реально изменённые текстовые поля — тело одного элемента батча. */
  const changes = useMemo(() => {
    const result: BatchTextInput[] = [];
    for (const draft of Object.values(drafts)) {
      const original = originals.get(draft.id);
      if (!original) continue;
      const fields: BatchTextFields = {};
      if (draft.title !== original.title) fields.title = draft.title;
      if (draft.summary !== (original.summary ?? '')) fields.summary = draft.summary;
      if (draft.contentMd !== original.contentMd) fields.contentMd = draft.contentMd;
      if (Object.keys(fields).length > 0) {
        result.push({ id: draft.id, version: original.version, fields });
      }
    }
    return result;
  }, [drafts, originals]);

  const batch = useMutation({
    mutationFn: (items: BatchTextInput[]) => adminBatchText(items),
    onSuccess: (result) => {
      setError(null);
      setExpanded(null);
      if (result.updated.length > 0) {
        setDrafts((previous) => {
          const next = { ...previous };
          for (const node of result.updated) {
            next[node.id] = toDraft(node);
          }
          return next;
        });
      }
      pushToast({ title: ru.admin.texts.changed(result.count), tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      void queryClient.invalidateQueries({ queryKey: ['node'] });
    },
    onError: (mutationError) => {
      const message = `${ru.admin.texts.error}: ${errorMessage(mutationError)}`;
      setError(message);
      pushToast({ title: ru.admin.texts.error, description: errorMessage(mutationError), tone: 'error' });
    },
  });

  const update = (id: string, key: 'title' | 'summary' | 'contentMd', value: string) => {
    setDrafts((current) => {
      const row = current[id];
      return row ? { ...current, [id]: { ...row, [key]: value } } : current;
    });
    setError(null);
  };

  const dirty = changes.length > 0;
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty]);
  const handleBeforeUnload = useCallback(
    (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    },
    [dirty],
  );
  useBeforeUnload(handleBeforeUnload);
  const guardLeave = (event: { preventDefault: () => void }) => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) event.preventDefault();
  };

  const apply = () => {
    if (changes.length === 0 || batch.isPending) return;
    if (changes.length > BATCH_LIMIT) {
      setError(ru.admin.texts.limit);
      return;
    }
    if (!window.confirm(ru.admin.texts.applyConfirm(changes.length))) return;
    batch.mutate(changes);
  };

  if (nodes.isLoading) return <AdminLoading />;
  if (nodes.isError) return <AdminError error={nodes.error} onRetry={() => void nodes.refetch()} />;

  const rows = nodes.data ?? [];

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.texts.title}
        lead={ru.admin.texts.lead}
        actions={
          <Link to="/admin/nodes" className="btn btn-sm" onClick={guardLeave}>
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.texts.openNodes}
          </Link>
        }
      />

      {error ? (
        <p className="mb-4 rounded-xl border border-bad/30 bg-bad/8 px-4 py-2.5 text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}

      <AdminPanel>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={changes.length === 0 || batch.isPending}
            onClick={apply}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.texts.apply}
          </button>
          <span className="font-mono text-[10px] text-faint">
            {changes.length}/{BATCH_LIMIT}
          </span>
          {changes.length === 0 ? <span className="text-xs text-faint">{ru.admin.texts.nothing}</span> : null}
        </div>

        {rows.length === 0 ? (
          <AdminEmpty text={ru.admin.nodes.empty} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="font-mono text-[9px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="pb-2">{ru.admin.texts.columnId}</th>
                  <th className="pb-2">{ru.admin.texts.columnTitle}</th>
                  <th className="pb-2">{ru.admin.texts.columnSummary}</th>
                  <th className="pb-2">{ru.admin.texts.columnContent}</th>
                  <th className="pb-2">{ru.admin.texts.columnVersion}</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((node) => {
                  const draft = drafts[node.id] ?? toDraft(node);
                  const expandedRow = expanded === node.id;
                  return (
                    <Fragment key={node.id}>
                      <tr className="border-t border-[color:var(--line)] align-middle">
                        <td className="py-2 font-mono text-[11px] text-faint">{node.id}</td>
                        <td className="py-2 pr-2">
                          <input
                            className="input"
                            value={draft.title}
                            onChange={(event) => update(node.id, 'title', event.target.value)}
                            aria-label={`${ru.admin.texts.columnTitle}: ${node.id}`}
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <input
                            className="input"
                            value={draft.summary}
                            onChange={(event) => update(node.id, 'summary', event.target.value)}
                            aria-label={`${ru.admin.texts.columnSummary}: ${node.id}`}
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-2">
                            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">
                              {firstLine(draft.contentMd)}
                            </code>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setExpanded(expandedRow ? null : node.id)}
                              aria-label={`${ru.admin.texts.editContent}: ${node.id}`}
                            >
                              {expandedRow ? ru.admin.texts.closeContent : ru.admin.texts.editContent}
                            </button>
                          </div>
                        </td>
                        <td className="py-2 font-mono text-[11px] text-faint">{node.version}</td>
                        <td className="py-2 text-right">
                          <Link
                            to={`/admin/nodes/${node.id}`}
                            className="text-xs text-brass hover:underline"
                            onClick={guardLeave}
                          >
                            {ru.admin.texts.openNode}
                          </Link>
                        </td>
                      </tr>
                      {expandedRow ? (
                        <tr>
                          <td colSpan={6} className="pb-3">
                            <textarea
                              className="input min-h-[120px] font-mono text-xs"
                              value={draft.contentMd}
                              onChange={(event) => update(node.id, 'contentMd', event.target.value)}
                              aria-label={`${ru.admin.texts.columnContent}: ${node.id}`}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>
    </div>
  );
}
