import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import { ru } from '@/locales/ru';
import { AtlasBackdrop } from './AtlasBackdrop';
import { AuthAstrolabe } from './AuthAstrolabe';

const THEME_KEY = 'st:theme';

function readTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function MeridianMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6Z" />
    </svg>
  );
}

interface AuthPortalProps {
  mode: 'login' | 'register';
  title: string;
  lead: string;
  children: ReactNode;
  footer: ReactNode;
}

/**
 * Общий портал входа и регистрации в стилистике Meridian: атлас на фоне,
 * декоративная астролябия, стеклянная карточка формы и переключение темы.
 */
export function AuthPortal({ mode, title, lead, children, footer }: AuthPortalProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>(readTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const kicker = mode === 'login' ? ru.auth.portalLoginKicker : ru.auth.portalRegisterKicker;
  const portalLead = mode === 'login' ? ru.auth.portalLead : ru.auth.portalLeadRegister;

  return (
    <div className="meridian auth-portal">
      <AtlasBackdrop />
      <span className="auth-portal__veil" aria-hidden="true" />

      <a
        href="#auth-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-brass focus:px-4 focus:py-2 focus:text-ink-950"
      >
        {ru.a11y.skipLink}
      </a>

      <header className="auth-topbar container">
        <Link to="/login" className="brand" aria-label={ru.meta.appName}>
          <span className="brand-mark">
            <MeridianMark />
          </span>
          <span className="brand-word">МЕРИДИАН</span>
          <span className="brand-sub">{ru.meta.appName}</span>
        </Link>

        <div className="auth-topbar__actions">
          <span className="version">V1.0</span>
          <button
            type="button"
            className="theme-toggle"
            onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
            aria-label={ru.a11y.toggleTheme}
            title={ru.a11y.toggleTheme}
          >
            <Sun className="icon-sun" aria-hidden="true" />
            <Moon className="icon-moon" aria-hidden="true" />
            <span>{theme === 'dark' ? ru.nav.themeDay : ru.nav.themeNight}</span>
          </button>
        </div>
      </header>

      <main id="auth-main" className="auth-portal__main">
        <section className="auth-portal__story" aria-labelledby="auth-portal-name">
          <p className="eyebrow">{ru.auth.portalEyebrow}</p>
          <h1 id="auth-portal-name" className="auth-portal__name">
            {ru.auth.portalName}
          </h1>
          <p className="auth-portal__lead">{portalLead}</p>

          <div className="auth-scene" aria-hidden="true">
            <AuthAstrolabe />
            <span className="auth-scene__tag t1">{ru.auth.portalSceneTags[0]}</span>
            <span className="auth-scene__tag t2">{ru.auth.portalSceneTags[1]}</span>
            <span className="auth-scene__tag t3">{ru.auth.portalSceneTags[2]}</span>
            <span className="auth-scene__tag t4">{ru.auth.portalSceneTags[3]}</span>
          </div>

          <div className="auth-portal__metrics">
            {ru.auth.portalMetrics.map((metric) => (
              <span key={metric} className="auth-metric">
                {metric}
              </span>
            ))}
          </div>
          <p className="auth-scene__caption">{ru.auth.portalSceneCaption}</p>
        </section>

        <section className="auth-portal__panel" aria-labelledby="auth-card-title">
          <div className="auth-card">
            <div className="auth-card__head">
              <p className="eyebrow">{kicker}</p>
              <h2 id="auth-card-title" className="auth-card__title">{title}</h2>
              <p className="auth-card__lead">{lead}</p>
            </div>
            {children}
            {footer}
          </div>
        </section>
      </main>

      <footer className="auth-portal__foot">
        <span>{ru.auth.portalFootNote}</span>
        <span>{ru.meta.tagline}</span>
      </footer>
    </div>
  );
}
