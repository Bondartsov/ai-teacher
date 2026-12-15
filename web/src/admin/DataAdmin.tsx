import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Database, Download, FileJson, Upload } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminExport, adminImport, errorMessage, isApiError } from '@/lib/api';
import { formatBytes, formatDate } from '@/lib/format';
import { isRecord } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminPageHeader, AdminPanel, Field } from './AdminUI';

type Mode = 'merge' | 'replace';

function isBundle(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return Array.isArray(value.branches) && Array.isArray(value.nodes) && Array.isArray(value.achievements);
}

/** Достаёт список замечаний валидатора из ApiError.details для показа админу. */
function importErrorIssues(error: unknown): string[] {
  if (!isApiError(error) || !isRecord(error.details)) return [];
  const report = isRecord(error.details.report) ? error.details.report : null;
  const raw = Array.isArray(report?.issues)
    ? report.issues
    : Array.isArray(error.details.issues)
      ? error.details.issues
      : [];
  return raw
    .filter(isRecord)
    .slice(0, 12)
    .map((issue) => {
      const where = String(issue.entity ?? issue.path ?? '').trim();
      const message = String(issue.message ?? issue.code ?? '').trim();
      return where ? `${where}: ${message}` : message;
    })
    .filter(Boolean);
}

/** Экспорт и импорт всего дерева одним JSON-файлом. */
export function DataAdmin() {
  const pushToast = useAppStore((state) => state.pushToast);
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('merge');
  const [raw, setRaw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const parsed: unknown = useMemo(() => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }, [raw]);

  const download = async () => {
    setBusy(true);
    try {
      const bundle = await adminExport();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `skill-tree-export-${formatDate(new Date())}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      pushToast({ title: ru.admin.data.exportDone, tone: 'success' });
    } catch (exportError) {
      pushToast({ title: ru.toasts.adminError, description: errorMessage(exportError), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setRaw(await file.text());
      setError(null);
      setIssues([]);
    } catch {
      setError(ru.admin.data.invalidJson);
    }
  };

  const applyImport = async () => {
    setError(null);
    setIssues([]);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      setError(ru.admin.data.invalidJson);
      return;
    }
    if (!isBundle(data)) {
      setError(ru.admin.data.invalidJson);
      return;
    }
    if (mode === 'replace' && !window.confirm(ru.admin.data.replaceConfirm)) return;

    setBusy(true);
    setIssues([]);
    try {
      const result = await adminImport(mode, data);
      pushToast({
        title: ru.admin.data.imported,
        description: `${result.imported.branches} / ${result.imported.nodes} / ${result.imported.achievements}`,
        tone: 'success',
      });
      setRaw('');
      setError(null);
      if (fileRef.current) fileRef.current.value = '';
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      void queryClient.invalidateQueries({ queryKey: ['node'] });
    } catch (importError) {
      setError(errorMessage(importError));
      setIssues(importErrorIssues(importError));
      pushToast({ title: ru.toasts.adminError, description: errorMessage(importError), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <AdminPageHeader title={ru.admin.data.title} lead={ru.admin.data.lead} />

      <div className="grid gap-4 lg:grid-cols-2">
        <AdminPanel>
          <h2 className="flex items-center gap-2 font-display text-lg text-parchment">
            <Download className="h-4 w-4 text-brass" aria-hidden="true" />
            {ru.admin.data.export}
          </h2>
          <p className="mt-2 text-sm text-muted">{ru.admin.data.exportHint}</p>
          <button type="button" className="btn btn-primary btn-sm mt-5" disabled={busy} onClick={() => void download()}>
            <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.data.export}
          </button>
        </AdminPanel>

        <AdminPanel>
          <h2 className="flex items-center gap-2 font-display text-lg text-parchment">
            <Upload className="h-4 w-4 text-brass" aria-hidden="true" />
            {ru.admin.data.import}
          </h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label={ru.admin.data.importFile} htmlFor="import-file">
              <input
                id="import-file"
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="input py-1.5 text-xs"
                onChange={(event) => void pickFile(event.target.files?.[0])}
              />
            </Field>
            <Field label={ru.admin.data.importMode} htmlFor="import-mode">
              <select
                id="import-mode"
                className="input"
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="merge">{ru.admin.data.merge}</option>
                <option value="replace">{ru.admin.data.replace}</option>
              </select>
            </Field>
          </div>

          {raw ? (
            <div className="mt-4 rounded-xl border border-[color:var(--line)] bg-ink-900/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-faint">
                {ru.admin.data.preview} · {ru.admin.data.size(formatBytes(new Blob([raw]).size))}
              </p>
              {isRecord(parsed) ? (
                <p className="mt-2 text-xs text-muted">
                  {Array.isArray(parsed.branches) ? parsed.branches.length : 0} ·{' '}
                  {Array.isArray(parsed.nodes) ? parsed.nodes.length : 0} ·{' '}
                  {Array.isArray(parsed.achievements) ? parsed.achievements.length : 0}
                </p>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <div className="mt-3 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-xs text-bad" role="alert">
              <p>{error}</p>
              {issues.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-4">
                  {issues.map((issue, index) => (
                    <li key={`${index}-${issue}`}>{issue}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            className="btn btn-primary btn-sm mt-5"
            disabled={busy || !raw}
            onClick={() => void applyImport()}
          >
            <Database className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.data.apply}
          </button>
        </AdminPanel>
      </div>
    </div>
  );
}
