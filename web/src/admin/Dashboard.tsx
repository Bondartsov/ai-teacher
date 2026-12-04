import { Link } from 'react-router-dom';
import {
  Award,
  CircleAlert,
  CircleCheck,
  Database,
  GitBranch,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from 'lucide-react';
import { ru } from '@/locales/ru';
import { formatNumber } from '@/lib/format';
import { AdminError, AdminLoading, AdminPageHeader, AdminPanel } from './AdminUI';
import { useAdminTree, useAdminValidate } from './hooks';

export function Dashboard() {
  const tree = useAdminTree();
  const validate = useAdminValidate();

  if (tree.isLoading) return <AdminLoading label={ru.admin.dashboard.fullTree} />;
  if (tree.isError) return <AdminError error={tree.error} onRetry={() => void tree.refetch()} />;

  const branches = tree.data?.branches ?? [];
  const nodes = tree.data?.nodes ?? [];
  const achievements = tree.data?.achievements ?? [];
  const published = nodes.filter((node) => node.status === 'published').length;
  const drafts = nodes.filter((node) => node.status === 'draft').length;
  const soon = nodes.filter((node) => node.status === 'soon').length;
  const issues = validate.data?.issues ?? [];
  const errors = issues.filter((issue) => issue.severity === 'error').length;

  const cards = [
    { label: ru.admin.dashboard.branches, value: branches.length, icon: GitBranch, to: '/admin/branches' },
    { label: ru.admin.dashboard.nodes, value: nodes.length, icon: Waypoints, to: '/admin/nodes' },
    { label: ru.admin.dashboard.published, value: published, icon: CircleCheck, to: '/admin/nodes' },
    { label: ru.admin.dashboard.drafts, value: drafts, icon: Sparkles, to: '/admin/nodes' },
    { label: ru.admin.dashboard.soon, value: soon, icon: ShieldCheck, to: '/admin/nodes' },
    { label: ru.admin.dashboard.achievements, value: achievements.length, icon: Award, to: '/admin/achievements' },
  ];

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.dashboard.title}
        lead={ru.admin.dashboard.lead}
        actions={
          <>
            <Link to="/admin/nodes/new" className="btn btn-primary btn-sm">
              <Waypoints className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.dashboard.quickCreate}
            </Link>
            <Link to="/admin/branches/new" className="btn btn-sm">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.dashboard.quickBranch}
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              to={card.to}
              className="surface group p-4 transition-colors hover:border-brass/30"
            >
              <Icon className="h-4 w-4 text-brass" aria-hidden="true" />
              <p className="mt-3 font-display text-2xl text-parchment">{formatNumber(card.value)}</p>
              <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-faint transition-colors group-hover:text-brass">
                {card.label}
              </p>
            </Link>
          );
        })}
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <AdminPanel>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 font-display text-lg text-parchment">
                <ShieldCheck className="h-4 w-4 text-brass" aria-hidden="true" />
                {ru.admin.validate.title}
              </h2>
              <p className="mt-1 text-xs text-muted">
                {validate.isError
                  ? ru.admin.validate.error
                  : errors > 0
                    ? ru.admin.dashboard.validateIssues(errors)
                    : ru.admin.dashboard.validateOk}
              </p>
            </div>
            <Link to="/admin/validate" className="btn btn-ghost btn-sm">
              {ru.admin.dashboard.openValidate}
            </Link>
          </div>
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-[color:var(--line)] bg-ink-900/50 px-3 py-2.5">
            {validate.isError ? (
              <CircleAlert className="h-4 w-4 text-warn" aria-hidden="true" />
            ) : errors > 0 ? (
              <CircleAlert className="h-4 w-4 text-bad" aria-hidden="true" />
            ) : (
              <CircleCheck className="h-4 w-4 text-good" aria-hidden="true" />
            )}
            <span className="text-xs text-muted">
              {validate.isLoading
                ? ru.common.loading
                : validate.isError
                  ? ru.common.error
                  : errors > 0
                    ? ru.admin.dashboard.validateIssues(errors)
                    : ru.admin.dashboard.validateOk}
            </span>
          </div>
        </AdminPanel>

        <AdminPanel>
          <h2 className="flex items-center gap-2 font-display text-lg text-parchment">
            <Database className="h-4 w-4 text-brass" aria-hidden="true" />
            {ru.admin.dashboard.fullTree}
          </h2>
          <p className="mt-1 text-xs text-muted">{ru.admin.dashboard.fullTreeLead}</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-[color:var(--line)] px-3 py-2">
              <p className="font-display text-xl text-parchment">{branches.length}</p>
              <p className="font-mono text-[9px] uppercase tracking-wider text-faint">{ru.admin.dashboard.branches}</p>
            </div>
            <div className="rounded-lg border border-[color:var(--line)] px-3 py-2">
              <p className="font-display text-xl text-parchment">{nodes.length}</p>
              <p className="font-mono text-[9px] uppercase tracking-wider text-faint">{ru.admin.dashboard.nodes}</p>
            </div>
            <div className="rounded-lg border border-[color:var(--line)] px-3 py-2">
              <p className="font-display text-xl text-parchment">{achievements.length}</p>
              <p className="font-mono text-[9px] uppercase tracking-wider text-faint">{ru.admin.dashboard.achievements}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/admin/data" className="btn btn-sm">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.nav.data}
            </Link>
            <Link to="/admin/progress" className="btn btn-sm">
              {ru.admin.nav.progress}
            </Link>
          </div>
        </AdminPanel>
      </div>
    </div>
  );
}
