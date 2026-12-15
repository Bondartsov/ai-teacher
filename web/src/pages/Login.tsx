import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, LogIn, UserRound } from 'lucide-react';
import { ru } from '@/locales/ru';
import { authErrorMessage, safeReturnTo } from '@/lib/auth';
import { Field } from '@/admin/AdminUI';
import { useAuthStore } from '@/store/useAuthStore';

export function Login() {
  const signIn = useAuthStore((state) => state.signIn);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [loginValue, setLoginValue] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(loginValue.trim(), password, remember);
      navigate(safeReturnTo(searchParams.get('returnTo')), { replace: true });
    } catch (submitError) {
      setError(authErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="eyebrow">{ru.auth.eyebrow}</p>
        <h1 className="font-display text-3xl text-parchment">{ru.auth.loginTitle}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">{ru.auth.loginLead}</p>

        <form className="surface mt-6 p-6" onSubmit={(event) => void onSubmit(event)}>
          <Field label={ru.auth.loginField} htmlFor="login-name" hint={ru.auth.loginHint} required>
            <div className="relative">
              <UserRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                id="login-name"
                type="text"
                value={loginValue}
                onChange={(event) => setLoginValue(event.target.value)}
                className="input h-11 pl-9"
                autoComplete="username"
                minLength={3}
                maxLength={32}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'auth-error' : undefined}
                required
                disabled={submitting}
              />
            </div>
          </Field>

          <div className="mt-4">
            <Field label={ru.auth.passwordField} htmlFor="login-password" hint={ru.auth.passwordHint} required>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden="true" />
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="input h-11 pl-9"
                  autoComplete="current-password"
                  maxLength={128}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'auth-error' : undefined}
                  required
                  disabled={submitting}
                />
              </div>
            </Field>
          </div>

          <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
              disabled={submitting}
            />
            {ru.auth.remember}
          </label>

          {error ? (
            <p id="auth-error" className="mt-4 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-xs text-bad" role="alert">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary mt-5 w-full" disabled={submitting}>
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {submitting ? ru.auth.submitting : ru.auth.submitLogin}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-muted">
          {ru.auth.noAccount}{' '}
          <Link to="/register" className="transition-colors hover:text-brass">
            {ru.auth.toRegister}
          </Link>
        </p>
      </div>
    </div>
  );
}
