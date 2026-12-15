import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, UserRound, UserPlus } from 'lucide-react';
import { ru } from '@/locales/ru';
import { authErrorMessage, safeReturnTo } from '@/lib/auth';
import { Field } from '@/admin/AdminUI';
import { useAuthStore } from '@/store/useAuthStore';
import { AuthPortal } from '@/components/AuthPortal';

export function Register() {
  const signUp = useAuthStore((state) => state.signUp);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [loginValue, setLoginValue] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(ru.auth.errors.passwordMismatch);
      return;
    }
    setSubmitting(true);
    try {
      await signUp(loginValue.trim(), password, remember);
      navigate(safeReturnTo(searchParams.get('returnTo')), { replace: true });
    } catch (submitError) {
      setError(authErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthPortal
      mode="register"
      title={ru.auth.registerTitle}
      lead={ru.auth.registerLead}
      footer={
        <p className="auth-switch">
          {ru.auth.hasAccount}{' '}
          <Link to="/login" className="auth-link">
            {ru.auth.toLogin}
          </Link>
        </p>
      }
    >
      <form className="auth-form" onSubmit={(event) => void onSubmit(event)}>
        <Field label={ru.auth.loginField} htmlFor="register-name" hint={ru.auth.loginHint} required>
          <div className="auth-input-wrap relative">
            <UserRound className="auth-field-icon pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <input
              id="register-name"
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

        <Field label={ru.auth.passwordField} htmlFor="register-password" hint={ru.auth.passwordHint} required>
          <div className="auth-input-wrap relative">
            <KeyRound className="auth-field-icon pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <input
              id="register-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="input h-11 pl-9"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'auth-error' : undefined}
              required
              disabled={submitting}
            />
          </div>
        </Field>

        <Field label={ru.auth.confirmField} htmlFor="register-confirm" required>
          <div className="auth-input-wrap relative">
            <KeyRound className="auth-field-icon pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <input
              id="register-confirm"
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="input h-11 pl-9"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              aria-invalid={confirm !== '' && confirm !== password}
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
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          {submitting ? ru.auth.submitting : ru.auth.submitRegister}
        </button>
      </form>
    </AuthPortal>
  );
}
