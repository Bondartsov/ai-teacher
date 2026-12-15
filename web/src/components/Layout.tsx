import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Moon, Sun } from 'lucide-react';
import { ru } from '@/locales/ru';
import { readAdminToken } from '@/lib/adminToken';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { AtlasBackdrop } from './AtlasBackdrop';
import { ToastHost } from './ToastHost';

const THEME_KEY = 'st:theme';

function readTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

const NAV = [
  { to: '/', label: ru.nav.tree, end: true },
  { to: '/search', label: ru.nav.search, end: false },
  { to: '/profile', label: ru.nav.profile, end: false },
] as const;

function MeridianMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6Z" />
    </svg>
  );
}

function ThemeToggle({ theme, onToggle }: { theme: 'dark' | 'light'; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="theme-toggle"
      aria-label={ru.a11y.toggleTheme}
      title={ru.a11y.toggleTheme}
    >
      <Sun className="icon-sun" aria-hidden="true" />
      <Moon className="icon-moon" aria-hidden="true" />
      <span>{theme === 'dark' ? ru.nav.themeDay : ru.nav.themeNight}</span>
    </button>
  );
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isHome = location.pathname === '/';
  const [theme, setTheme] = useState<'dark' | 'light'>(readTheme);
  const user = useAuthStore((state) => state.user);
  const signOut = useAuthStore((state) => state.signOut);
  const adminToken = useAppStore((state) => state.adminToken);
  const showAdminLink = user?.role === 'admin' || adminToken.length > 0 || Boolean(readAdminToken());

  const handleSignOut = async () => {
    await signOut();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));

  return (
    <div className="meridian flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-brass focus:px-4 focus:py-2 focus:text-ink-950">
        {ru.a11y.skipLink}
      </a>

      <AtlasBackdrop soft={!isHome} />

      <header className="topnav">
        <div className="container topnav-inner">
          <Link to="/" className="brand" aria-label={ru.meta.appName}>
            <span className="brand-mark">
              <MeridianMark />
            </span>
            <span className="brand-word">МЕРИДИАН</span>
            <span className="brand-sub">{ru.meta.appName}</span>
          </Link>

          <nav aria-label={ru.meta.appName}>
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
            {showAdminLink ? (
              <NavLink
                to="/admin"
                className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
              >
                {ru.nav.admin}
              </NavLink>
            ) : null}
          </nav>

          <div className="nav-actions">
            <span className="version">V1.0</span>
            {user ? <span className="meta nav-user-login" title={user.login}>{user.login}</span> : null}
            {user ? (
              <button type="button" className="btn btn-ghost" onClick={() => void handleSignOut()}>
                {ru.auth.logout}
              </button>
            ) : null}
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </div>

        <div className="container topnav-mobile" aria-label={ru.meta.appName}>
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
          {showAdminLink ? (
            <Link to="/admin" className="nav-link">
              {ru.nav.admin}
            </Link>
          ) : null}
          {user ? (
            <span className="nav-link nav-user-mobile" title={user.login}>
              {user.login}
            </span>
          ) : null}
        </div>
      </header>

      <main id="main" className="flex-1">
        <Outlet />
      </main>

      <footer className="pagefoot">
        <div className="container row-between">
          <span className="meta">{ru.footer.note} · {ru.meta.tagline}</span>
          <span className="meta">
            {ru.footer.stage}
            {showAdminLink ? (
              <>
                {' · '}
                <Link to="/admin" className="transition-colors hover:text-brass">
                  {ru.footer.admin}
                </Link>
              </>
            ) : null}
          </span>
        </div>
      </footer>

      <ToastHost />
    </div>
  );
}
