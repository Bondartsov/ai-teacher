/**
 * Разбор и сериализация cookie без внешних зависимостей.
 *
 * Нужны только сессионные cookie (ADR-001): минимальный и предсказуемый
 * формат, без подписи и шифрования на этом уровне — токен случайный, в БД
 * лежит только его SHA-256, транспорт защищает Secure в проде.
 */

/** Атрибуты Set-Cookie. По умолчанию HttpOnly, SameSite=Lax, Path=/. */
export interface CookieOptions {
  /** Max-Age в секундах; 0 — удалить cookie. Без значения — session-cookie. */
  maxAgeSec?: number;
  /** Флаг Secure (в проде обязан быть true). */
  secure?: boolean;
  /** HttpOnly включён по умолчанию; false — только для осознанных случаев. */
  httpOnly?: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
  path?: string;
}

/**
 * Разбирает заголовок Cookie в словарь. Битые пары и некорректный
 * percent-encoding не бросают исключение: значение остаётся сырым.
 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (header === undefined || header.trim() === '') {
    return result;
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    if (name === '') {
      continue;
    }
    const raw = part.slice(separator + 1).trim();
    if (raw === '') {
      result[name] = '';
      continue;
    }
    try {
      result[name] = decodeURIComponent(raw);
    } catch {
      result[name] = raw;
    }
  }
  return result;
}

/** Сериализует Set-Cookie с безопасными значениями по умолчанию. */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  segments.push(`Path=${options.path ?? '/'}`);
  if (options.maxAgeSec !== undefined) {
    const maxAge = Math.max(0, Math.floor(options.maxAgeSec));
    segments.push(`Max-Age=${maxAge}`);
  }
  if (options.httpOnly !== false) {
    segments.push('HttpOnly');
  }
  segments.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  if (options.secure === true) {
    segments.push('Secure');
  }
  return segments.join('; ');
}
