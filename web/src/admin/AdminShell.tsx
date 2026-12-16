import { useEffect, useState, type MouseEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Award,
  Database,
  Eye,
  EyeOff,
  FileText,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  Users,
  Waypoints,
} from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminVerify, errorMessage, getTreeFull, isApiError } from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { ToastHost } from '@/components/ToastHost';
import { AtlasBackdrop } from '@/components/AtlasBackdrop';
import { confirmLeaveDirty } from './dirtyGuard';
import { ADMIN_KEYS } from './hooks';

const NAV = [
  { to: '/admin', label: ru.admin.nav.dashboard, icon: LayoutDashboard, end: true },
  { to: '/admin/branches', label: ru.admin.nav.branches, icon: GitBranch, end: false },
  { to: '/admin/nodes', label: ru.admin.nav.nodes, icon: Waypoints, end: false },
  { to: '/admin/texts', label: ru.admin.nav.texts, icon: FileText, end: false },
  { to: '/admin/achievements', label: ru.admin.nav.achievements, icon: Award, end: false },
  { to: '/admin/validate', label: ru.admin.nav.validate, icon: ShieldCheck, end: false },
  { to: '/admin/data', label: ru.admin.nav.data, icon: Database, end: false },
  { to: '/admin/users', label: ru.admin.nav.progress, icon: Users, end: false },
] as const;

/** Фон админки в стилистике Meridian: мягкий атлас без смешивания градиентов. */
function AdminBackdrop() {
  return (
    <div className="meridian admin-backdrop" aria-hidden="true">
      <AtlasBackdrop soft />
    </div>
  );
}

function TokenGate() {
  const setAdminToken = useAppStore((state) => state.setAdminToken);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verify = useMutation({
    mutationFn: (token: string) => adminVerify(token),
    onSuccess: (tree, token) => {
      setAdminToken(token);
      setValue('');
      setError(null);
      queryClient.setQueryData(ADMIN_KEYS.tree, tree);
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      navigate('/admin', { replace: true });
    },
    onError: (mutationError) => {
      setError(isApiError(mutationError) && mutationError.status === 401 ? ru.admin.tokenInvalid : errorMessage(mutationError));
    },
  });

  return (
    <div className="admin-shell min-h-screen">
      <AdminBackdrop />
      <div className="grid min-h-screen place-items-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3">
            <span className="relative grid h-11 w-11 place-items-center">
              <span className="absolute inset-0 rounded-full border border-brass/40" />
              <span className="absolute inset-[7px] rounded-full border border-parchment/20" />
              <span className="h-2.5 w-2.5 rounded-full bg-brass shadow-[0_0_16px_3px_rgba(232,177,92,0.45)]" />
            </span>
            <div>
              <p className="eyebrow">{ru.admin.eyebrow}</p>
              <h1 className="font-display text-2xl text-parchment">{ru.admin.title}</h1>
            </div>
          </div>

          <form
            className="surface p-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (!value.trim()) {
                setError(ru.admin.tokenMissing);
                return;
              }
              verify.mutate(value.trim());
            }}
          >
            <p className="text-sm leading-6 text-muted">{ru.admin.lead}</p>

            <div className="mt-5 field">
              <label htmlFor="admin-token" className="label">
                {ru.admin.tokenLabel}
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden="true" />
                <input
                  id="admin-token"
                  type={visible ? 'text' : 'password'}
                  value={value}
                  onChange={(event) => {
                    setValue(event.target.value);
                    setError(null);
                  }}
                  placeholder={ru.admin.tokenPlaceholder}
                  className="input h-11 pl-9 pr-10 font-mono text-xs"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={Boolean(error)}
                  aria-describedby="admin-token-note"
                  disabled={verify.isPending}
                />
                <button
                  type="button"
                  onClick={() => setVisible((current) => !current)}
                  className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-faint hover:text-parchment"
                  aria-label={visible ? ru.common.close : ru.common.preview}
                >
                  {visible ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              </div>
              <p id="admin-token-note" className="text-[11px] leading-4 text-faint">
                {ru.admin.tokenNote}
              </p>
            </div>

            {error ? (
              <p className="mt-3 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-xs text-bad" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className="btn btn-primary mt-5 w-full" disabled={verify.isPending}>
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              {verify.isPending ? ru.common.loading : ru.admin.tokenSubmit}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-faint">
            <Link to="/" className="inline-flex items-center gap-1 transition-colors hover:text-brass">
              {ru.nav.tree}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </Link>
            <span>{ru.footer.stage}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminShell() {
  const adminToken = useAppStore((state) => state.adminToken);
  const logoutAdmin = useAppStore((state) => state.logoutAdmin);
  const authUser = useAuthStore((state) => state.user);
  const authStatus = useAuthStore((state) => state.status);
  const signOut = useAuthStore((state) => state.signOut);
  // Волна 5: оболочка открывается и по admin-сессии (cookie), без токена.
  // Обычный пользователь/аноним по-прежнему видит TokenGate.
  const sessionAdmin = authUser?.role === 'admin';
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [authError, setAuthError] = useState<string | null>(null);

  const verify = useQuery({
    queryKey: ['admin', 'verify', adminToken],
    queryFn: ({ signal }) => getTreeFull(signal),
    enabled: adminToken.length > 0,
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!verify.error) return;
    if (isApiError(verify.error) && verify.error.status === 401) {
      logoutAdmin();
      setAuthError(ru.admin.tokenInvalid);
    }
  }, [verify.error, logoutAdmin]);

  const handleLogout = () => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) return;
    logoutAdmin();
    queryClient.removeQueries({ queryKey: ['admin'] });
    queryClient.removeQueries({ queryKey: ['tree', 'full'] });
    setAuthError(null);
    navigate('/admin', { replace: true });
  };

  const handleSessionLogout = async () => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) return;
    await signOut();
    navigate('/login', { replace: true });
  };

  /** Декларативный роутер: клики по внутренним ссылкам спрашиваем вручную. */
  const guardLeave = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) event.preventDefault();
  };

  if (!adminToken && !sessionAdmin) {
    if (authStatus === 'loading') {
      return (
        <div className="admin-shell min-h-screen">
          <AdminBackdrop />
          <div className="grid min-h-screen place-items-center" role="status">
            <p className="text-sm text-muted">{ru.common.loading}</p>
          </div>
        </div>
      );
    }
    return (
      <>
        <TokenGate />
        {authError ? <span className="sr-only" role="alert">{authError}</span> : null}
      </>
    );
  }

  return (
    <div className="admin-shell min-h-screen">
      <AdminBackdrop />
      <header className="sticky top-0 z-40 border-b border-[color:var(--line)] bg-ink-950/85 backdrop-blur-xl">
        <div className="shell flex flex-wrap items-center gap-3 py-3">
          <Link to="/admin" className="flex items-center gap-2.5" onClick={guardLeave}>
            <span className="relative grid h-8 w-8 place-items-center">
              <span className="absolute inset-0 rounded-full border border-brass/40" />
              <span className="h-2 w-2 rounded-full bg-brass" />
            </span>
            <span className="min-w-0">
              <span className="block font-display text-base leading-none text-parchment">{ru.admin.title}</span>
              <span className="mt-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-faint">{ru.admin.eyebrow}</span>
            </span>
          </Link>

          <span className="ml-auto hidden items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-good sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.loggedIn}
          </span>

          <Link to="/" className="btn btn-ghost btn-sm" onClick={guardLeave}>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.nav.tree}
          </Link>
          {/* Выход из admin-сессии завершает и сессию, и токен вкладки; при
              входе только по токену — просто очищает токен этой вкладки. */}
          {sessionAdmin ? (
            <button
              type="button"
              onClick={() => void handleSessionLogout()}
              className="btn btn-sm border-[color:var(--line-strong)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.auth.logout}
            </button>
          ) : adminToken ? (
            <button type="button" onClick={handleLogout} className="btn btn-sm border-[color:var(--line-strong)]">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.tokenLogout}
            </button>
          ) : null}
        </div>

        <nav className="shell flex gap-1 overflow-x-auto pb-2 lg:hidden" aria-label={ru.admin.title}>
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={guardLeave}
                className={({ isActive }) =>
                  `inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${
                    isActive ? 'bg-brass/10 text-brass' : 'text-muted hover:text-parchment'
                  }`
                }
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>
      </header>

      <div className="shell flex gap-6 py-6">
        <aside className="hidden w-52 shrink-0 lg:block">
          <nav className="sticky top-24 space-y-1" aria-label={ru.admin.title}>
            {NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={guardLeave}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? 'border border-brass/25 bg-brass/8 text-brass'
                        : 'border border-transparent text-muted hover:bg-parchment/5 hover:text-parchment'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          {verify.isError && !isApiError(verify.error) ? (
            <div className="mb-4 rounded-xl border border-warn/30 bg-warn/8 px-4 py-2.5 text-xs text-warn" role="alert">
              {errorMessage(verify.error)}
            </div>
          ) : null}
          <Outlet />
        </div>
      </div>

      <ToastHost />
    </div>
  );
}
