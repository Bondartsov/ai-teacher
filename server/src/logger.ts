/**
 * Структурированное логирование (pino).
 *
 * Каждая запись содержит: timestamp (ДД.ММ.ГГГГ ЧЧ:ММ:СС), level, module,
 * message, context. Ошибки пишутся с type/message/stack.
 *
 * Логи идут двумя потоками: stdout (для разработки и контейнера) и БД
 * (таблица logs — durable-хранилище по стандарту logging-standard).
 * Секреты и токены маскируются redaction-правилами pino.
 */

import { Writable } from 'node:stream';
import pino, { type Logger } from 'pino';
import pinoPretty from 'pino-pretty';

/** Запись лога в том виде, в котором она попадает в БД. */
export interface LogEntry {
  timestamp?: string;
  level?: string;
  module?: string;
  message?: string;
  context?: unknown;
  error?: unknown;
}

/** Контекст записи: только явные поля, без целых объектов запроса. */
export type LogContext = Record<string, unknown>;

function ruTimestamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-admin-token"]',
  'headers.authorization',
  'headers.cookie',
  'headers["x-admin-token"]',
  'adminToken',
  'ADMIN_TOKEN',
  'token',
  'secret',
  'password',
  '*.adminToken',
  '*.password',
  '*.secret',
  'context.adminToken',
  'context.token',
  'context.password',
];

/** Поток, который буферизует записи до подключения БД и затем пишет в неё. */
class DbLogStream extends Writable {
  private sink: ((entry: LogEntry) => void) | null = null;

  private readonly buffer: LogEntry[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '') {
        continue;
      }
      try {
        const entry = JSON.parse(trimmed) as LogEntry;
        if (this.sink) {
          this.sink(entry);
        } else if (this.buffer.length < 1000) {
          this.buffer.push(entry);
        }
      } catch {
        // Битая строка не должна ломать логирование — пропускаем.
      }
    }
    callback();
  }

  attach(sink: (entry: LogEntry) => void): void {
    this.sink = sink;
    const pending = this.buffer.splice(0, this.buffer.length);
    for (const entry of pending) {
      sink(entry);
    }
  }
}

const dbStream = new DbLogStream();

const usePretty = process.env.LOG_PRETTY === '1' && process.env.NODE_ENV !== 'production';
const stdoutStream: NodeJS.WritableStream = usePretty
  ? (pinoPretty({
      colorize: true,
      translateTime: false,
      ignore: 'pid,hostname,app',
      singleLine: false,
    }) as unknown as NodeJS.WritableStream)
  : process.stdout;

const initialLevel = process.env.LOG_LEVEL ?? 'info';

/** Корневой логгер приложения. */
export const logger: Logger = pino(
  {
    level: initialLevel,
    messageKey: 'message',
    errorKey: 'error',
    base: { app: 'ai-teacher', pid: process.pid },
    timestamp: () => `,"timestamp":"${ruTimestamp()}"`,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  },
  pino.multistream([
    { level: 'trace', stream: stdoutStream },
    { level: 'trace', stream: dbStream },
  ]),
);

/** Меняет уровень логирования после чтения конфигурации. */
export function setLogLevel(level: string): void {
  logger.level = level;
}

/** Подключает durable-хранилище логов (таблица logs). */
export function attachLogSink(sink: (entry: LogEntry) => void): void {
  dbStream.attach(sink);
}

/** Приводит любое значение ошибки к сериализуемому виду. */
export function normalizeError(error: unknown): { type: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      type: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === 'string') {
    return { type: 'string', message: error };
  }
  return { type: typeof error, message: JSON.stringify(error) };
}

export function logDebug(module: string, message: string, context: LogContext = {}): void {
  logger.debug({ module, context }, message);
}

export function logInfo(module: string, message: string, context: LogContext = {}): void {
  logger.info({ module, context }, message);
}

export function logWarn(module: string, message: string, context: LogContext = {}): void {
  logger.warn({ module, context }, message);
}

export function logError(
  module: string,
  message: string,
  error: unknown,
  context: LogContext = {},
): void {
  logger.error({ module, context, error: normalizeError(error) }, message);
}
