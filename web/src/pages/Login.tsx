import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, LogIn, UserRound } from 'lucide-react';
import { ru } from '@/locales/ru';
import { authErrorMessage, safeReturnTo } from '@/lib/auth';
import { Field } from '@/admin/AdminUI';
import { useAuthStore } from '@/store/useAuthStore';
import { AuthPortal } from '@/components/AuthPortal';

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
    <AuthPortal
      mode="login"
      title={ru.auth.loginTitle}
      lead={ru.auth.loginLead}
      footer={
        <p className="auth-switch">
          {ru.auth.noAccount}{' '}
          <Link to="/register" className="auth-link">
            {ru.auth.toRegister}
          </Link>
        </p>
      }
    >
      <form className="auth-form" onSubmit={(event) => void onSubmit(event)}>
        <Field label={ru.auth.loginField} htmlFor="login-name" hint={ru.auth.loginHint} required>
          <div className="auth-input-wrap relative">
            <UserRound className="auth-field-icon pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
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

        <Field label={ru.auth.passwordField} htmlFor="login-password" hint={ru.auth.passwordHint} required>
          <div className="auth-input-wrap relative">
            <KeyRound className="auth-field-icon pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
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

        <label className="auth-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
            disabled={submitting}
          />
          {ru.auth.remember}
        </label>

        {error ? (
          <p id="auth-error" className="auth-error" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn btn-primary auth-submit" disabled={submitting}>
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {submitting ? ru.auth.submitting : ru.auth.submitLogin}
        </button>
      </form>
    </AuthPortal>
  );
}
