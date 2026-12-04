/**
 * Admin-токен живёт ТОЛЬКО в sessionStorage текущей вкладки.
 * Никогда: URL, localStorage, логи, отчёты, аналитика.
 */
const STORAGE_KEY = 'st:admin-token';

export function readAdminToken(): string {
  try {
    return sessionStorage.getItem(STORAGE_KEY)?.trim() ?? '';
  } catch {
    // Приватный режим / отключённое хранилище: работаем без токена.
    return '';
  }
}

export function writeAdminToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) sessionStorage.setItem(STORAGE_KEY, clean);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Хранилище недоступно — токен останется только в памяти стора.
  }
}

export function clearAdminToken(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasAdminToken(): boolean {
  return readAdminToken().length > 0;
}
