import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ru } from '@/locales/ru';
import { useAuthStore } from '@/store/useAuthStore';

/**
 * Гейт защищённых экранов: loading — экран загрузки, anonymous — на login
 * с returnTo текущего пути, authenticated — содержимое.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="grid min-h-[50vh] place-items-center" role="status">
        <p className="text-sm text-muted">{ru.common.loading}</p>
      </div>
    );
  }

  if (status === 'anonymous') {
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />;
  }

  return <>{children}</>;
}
