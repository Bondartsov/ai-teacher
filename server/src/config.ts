/**
 * Конфигурация сервера: чтение .env и валидация переменных через zod.
 *
 * Секретов в коде нет: ADMIN_TOKEN приходит только из окружения. Значение
 * токена никогда не логируется — только факт его наличия.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUIZ_PASS_THRESHOLD as DEFAULT_QUIZ_PASS_THRESHOLD } from '@skill-tree/shared';
import { z } from 'zod';

/** Корень репозитория (server/src -> server -> корень). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Уровни логирования pino. */
export type LogLevelName = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

/** Итоговая конфигурация приложения. */
export interface Config {
  repoRoot: string;
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  adminToken: string;
  dbFile: string;
  webDist: string;
  logLevel: LogLevelName;
  /** Порог успешной сдачи квиза, проценты (1..100). Отдаётся публичному клиенту. */
  quizPassThreshold: number;
  /**
   * ADR-001: cookie сессий с флагом Secure (COOKIE_SECURE=1). В development
   * по умолчанию выключен; прод обязан включать. Опционально, чтобы старые
   * литералы Config в тестах не ломались.
   */
  cookieSecure?: boolean;
  /** Время жизни обычной сессии, часы. */
  sessionTtlHours?: number;
  /** Время жизни сессии с «запомнить меня», дни. */
  rememberTtlDays?: number;
  /** Разрешённые hostname для проверки Origin у cookie-сессий (из CORS_HOSTS). */
  csrfOrigins?: string[];
  /** Настройка Fastify trustProxy (TRUST_PROXY): false/true/hop count/список IP. */
  trustProxy?: boolean | number | string | string[];
  /** Некритичные замечания, которые нужно залогировать после старта логгера. */
  warnings: string[];
}

/** Разбор TRUST_PROXY: false/true, число hop'ов или список IP/подсетей через запятую. */
export function parseTrustProxy(raw: string | undefined): boolean | number | string[] {
  const value = (raw ?? '').trim();
  if (value === '' || value.toLowerCase() === 'false' || value === '0') {
    return false;
  }
  if (value.toLowerCase() === 'true') {
    return true;
  }
  if (/^\d+$/.test(value)) {
    return Number(value);
  }
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Разрешённые hostname по умолчанию: только локальные.
 * Единый источник дефолта для config (csrfOrigins) и CORS-плагина (app.ts).
 */
export const DEFAULT_CORS_HOSTS = 'localhost,127.0.0.1';

/** Разбор списка hostname: тот же формат, что и в CORS (запятые, trim, lower). */
export function parseHostList(raw: string): string[] {
  return raw
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
};

const EnvSchema = z.object({
  ADMIN_TOKEN: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65_535).default(3000)),
  DB_PATH: z.preprocess(emptyToUndefined, z.string().min(1).default('./data/app.db')),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  HOST: z.preprocess(emptyToUndefined, z.string().min(1).default('127.0.0.1')),
  /**
   * Q3: порог сдачи квиза настраивается окружением. Не секрет — значение
   * уходит публичному клиенту в /api/tree. Некорректное значение — ошибка
   * конфигурации, а не тихий откат к дефолту.
   */
  QUIZ_PASS_THRESHOLD: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(DEFAULT_QUIZ_PASS_THRESHOLD),
  ),
  /** Список hostname для CORS и проверки Origin у cookie-сессий (ADR-001). */
  CORS_HOSTS: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  /** '1' — cookie сессий с флагом Secure. Остальные значения — без Secure. */
  COOKIE_SECURE: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Доверие к X-Forwarded-For: false/true, число hop'ов или список IP/подсетей. */
  TRUST_PROXY: z.preprocess(emptyToUndefined, z.string().optional()),
});

/**
 * Подхватывает `.env` из корня и из `server/`, не перетирая уже заданные
 * переменные окружения. Ошибки чтения не фатальны — попадают в warnings.
 */
function loadEnvFiles(warnings: string[]): void {
  const loader = (process as NodeJS.Process & { loadEnvFile?: (path?: string) => void }).loadEnvFile;
  if (typeof loader !== 'function') {
    warnings.push('process.loadEnvFile недоступен: .env не загружен, используются переменные окружения');
    return;
  }
  for (const file of [resolve(REPO_ROOT, '.env'), resolve(REPO_ROOT, 'server', '.env')]) {
    if (!existsSync(file)) {
      continue;
    }
    try {
      loader.call(process, file);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`не удалось прочитать ${file}: ${reason}`);
    }
  }
}

/** Читает и валидирует конфигурацию. Бросает Error с понятным списком проблем. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const warnings: string[] = [];
  loadEnvFiles(warnings);

  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Некорректная конфигурация окружения: ${details}`);
  }

  const rawDbPath = parsed.data.DB_PATH;
  const dbFile = rawDbPath === ':memory:' || isAbsolute(rawDbPath)
    ? rawDbPath
    : resolve(REPO_ROOT, rawDbPath);

  const adminToken = parsed.data.ADMIN_TOKEN ?? '';
  if (adminToken === '') {
    warnings.push('ADMIN_TOKEN не задан — админ-эндпоинты отвечают 401');
  }

  const cookieSecure = parsed.data.COOKIE_SECURE === '1';
  if (!cookieSecure) {
    warnings.push(
      'COOKIE_SECURE не задан — cookie сессий без флага Secure допустимы только локально',
    );
  }

  return {
    repoRoot: REPO_ROOT,
    nodeEnv: parsed.data.NODE_ENV,
    port: parsed.data.PORT,
    host: parsed.data.HOST,
    adminToken,
    dbFile,
    webDist: join(REPO_ROOT, 'web', 'dist'),
    logLevel: parsed.data.LOG_LEVEL,
    quizPassThreshold: parsed.data.QUIZ_PASS_THRESHOLD,
    cookieSecure,
    sessionTtlHours: 12,
    rememberTtlDays: 30,
    csrfOrigins: parseHostList(parsed.data.CORS_HOSTS ?? DEFAULT_CORS_HOSTS),
    trustProxy: parseTrustProxy(parsed.data.TRUST_PROXY),
    warnings,
  };
}
