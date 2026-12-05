import { CircleAlert, CircleCheck, Info, RotateCcw, ShieldCheck } from 'lucide-react';
import { ru } from '@/locales/ru';
import { formatDateTime } from '@/lib/format';
import { isRecord } from '@/lib/types';
import { AdminError, AdminLoading, AdminPageHeader, AdminPanel } from './AdminUI';
import { useAdminValidate } from './hooks';

/** Сервер отдаёт `entity`; клиентский тип пока хранит только `path`. */
function issueLocation(issue: { path: string | null }): string {
  if (issue.path) return issue.path;
  const value: unknown = issue;
  if (!isRecord(value)) return '—';
  const entity = value.entity;
  return typeof entity === 'string' && entity ? entity : '—';
}

/**Отчёт валидатора дерева: ошибки блокируют импорт, предупреждения — нет. */
export function ValidateAdmin() {
  const validation = useAdminValidate();

  if (validation.isLoading) return <AdminLoading />;
  if (validation.isError) return <AdminError error={validation.error} onRetry={() => void validation.refetch()} />;

  const report = validation.data;
  const issues = report?.issues ?? [];
  const checkedAt = report?.checkedAt ?? new Date().toISOString();

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.validate.title}
        lead={ru.admin.validate.lead}
        actions={
          <button type="button" className="btn btn-sm" onClick={() => void validation.refetch()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.validate.run}
          </button>
        }
      />

      <AdminPanel>
        <div
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${
            report?.ok === false
              ? 'border-bad/30 bg-bad/8 text-bad'
              : 'border-good/30 bg-good/8 text-good'
          }`}
          role="status"
        >
          {report?.ok === false ? (
            <CircleAlert className="mt-0.5 h-4 w-4" aria-hidden="true" />
          ) : (
            <CircleCheck className="mt-0.5 h-4 w-4" aria-hidden="true" />
          )}
          <div>
            <p className="text-sm font-semibold">
              {report?.ok === false ? ru.admin.validate.issues : ru.admin.validate.ok}
            </p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-wider opacity-70">
              {ru.admin.validate.checkedAt}: {formatDateTime(checkedAt)}
            </p>
          </div>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="font-mono text-[9px] uppercase tracking-wider text-faint">
              <tr>
                <th className="pb-2">{ru.admin.validate.level}</th>
                <th className="pb-2">{ru.admin.validate.code}</th>
                <th className="pb-2">{ru.admin.validate.message}</th>
                <th className="pb-2">{ru.admin.validate.path}</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue, index) => (
                <tr key={`${issue.code}-${issue.path ?? index}`} className="border-t border-[color:var(--line)] align-top">
                  <td className="py-2.5">
                    <span className={`chip ${issue.severity === 'error' ? 'border-bad/30 text-bad' : 'border-warn/30 text-warn'}`}>
                      {issue.severity === 'error' ? <CircleAlert className="h-3 w-3" aria-hidden="true" /> : <Info className="h-3 w-3" aria-hidden="true" />}
                      {issue.severity === 'error' ? ru.admin.validate.critical : ru.admin.validate.warning}
                    </span>
                  </td>
                  <td className="py-2.5 font-mono text-[11px] text-brass">{issue.code}</td>
                  <td className="py-2.5 text-muted">{issue.message}</td>
                  <td className="py-2.5 font-mono text-[11px] text-faint">{issueLocation(issue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {issues.length === 0 ? (
            <p className="flex items-center gap-2 py-8 text-sm text-faint">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {ru.admin.validate.empty}
            </p>
          ) : null}
        </div>
      </AdminPanel>
    </div>
  );
}
