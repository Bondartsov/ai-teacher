import { QueryClient } from '@tanstack/react-query';

/**
 * Единственный QueryClient приложения (синглтон модуля).
 * Вынесен из App.tsx, чтобы обработчик 401 в useAuthStore мог очистить
 * кэш без циклических импортов (nit волны 6, пункт 4).
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 30_000,
    },
  },
});
