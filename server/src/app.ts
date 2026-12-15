/**
 * Сборка Fastify-приложения: плагины, маршруты, обработчик ошибок,
 * раздача собранного фронтенда из web/dist (если он есть).
 */

import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { isAdminRequest } from './auth';
import { DEFAULT_CORS_HOSTS, parseHostList, type Config } from './config';
import type { Store } from './db';
import { logError, logInfo, logWarn, logger } from './logger';
import { registerAdminRoutes } from './routes/admin';
import { registerAuthRoutes } from './routes/auth';
import { registerMeRoutes } from './routes/me';
import { registerNodeRoutes } from './routes/node';
import { registerProgressRoutes } from './routes/progress';
import { registerSearchRoutes } from './routes/search';
import { registerTreeRoutes } from './routes/tree';
import { sessionPlugin } from './session';

/** Контекст приложения, который получают маршруты. */
export interface AppContext {
  config: Config;
  store: Store;
}

/**
 * Разрешённые hostname для CORS: из конфигурации (csrfOrigins), иначе —
 * CORS_HOSTS/дефолт. Разбор и дефолт живут в config.ts, дубля литерала нет.
 */
function readCorsHosts(config: Config): Set<string> {
  const hosts = config.csrfOrigins ?? parseHostList(process.env.CORS_HOSTS ?? DEFAULT_CORS_HOSTS);
  return new Set(hosts);
}

/** Origin без хоста (curl, same-origin, `null`) разрешаем; прочие — только из списка. */
function isCorsOriginAllowed(origin: string | undefined, hosts: ReadonlySet<string>): boolean {
  if (!origin || origin === 'null') return true;
  try {
    return hosts.has(new URL(origin).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Публичные API-маршруты: точные пары «метод + путь», без префиксов.
 * Всё остальное под /api/ требует сессию или валидный админ-токен.
 *
 * Выход публичен намеренно: он идемпотентен (повторный вызов с уже
 * отозванной cookie обязан вернуть 204, а не 401) и ничего не раскрывает —
 * роут лишь отзывает сессию по cookie и очищает её.
 */
const PUBLIC_API_ROUTES = new Set([
  'GET /api/health',
  'HEAD /api/health',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/logout',
]);

/**
 * Глобальный gate для /api/*: пускает сессию и валидный `X-Admin-Token`
 * (CLI batch-patch, админка и тесты работают без cookie). Остальным — 401.
 * Хук регистрируется после сессионного плагина: `request.user` уже заполнен.
 */
function registerApiGate(app: FastifyInstance, config: Config): void {
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) {
      return;
    }
    if (PUBLIC_API_ROUTES.has(`${request.method.toUpperCase()} ${path}`)) {
      return;
    }
    if (request.user !== null || isAdminRequest(config, request)) {
      return;
    }
    logWarn('http', 'api access denied', {
      requestId: request.id,
      method: request.method,
      url: request.url,
    });
    return reply.code(401).send({
      error: { code: 'unauthorized', message: 'Требуется вход' },
    });
  });
}

/** Создаёт и настраивает Fastify-приложение. */
export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    trustProxy: (ctx.config.trustProxy ?? false) as boolean | string | string[],
  }) as unknown as FastifyInstance;

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    reply.header(
      'content-security-policy',
      "default-src 'self'; script-src 'self' 'sha256-/J8IMkufDVE0B88CaxB0HcdEHMv1BS67UusPLK7DNqw='; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    return payload;
  });

  // localhost-only: не отражаем произвольный Origin. Хосты задаются через CORS_HOSTS.
  const corsHosts = readCorsHosts(ctx.config);
  await app.register(cors, {
    origin: (origin, callback) => {
      if (isCorsOriginAllowed(origin, corsHosts)) {
        callback(null, true);
        return;
      }
      callback(new Error('CORS origin is not allowed'), false);
    },
  });
  await app.register(rateLimit, { global: false });

  // Плагин сессий — до роутов и до gate: onRequest-хуки выполняются в порядке
  // регистрации, gate должен видеть уже заполненный request.user.
  await sessionPlugin(app, { config: ctx.config, store: ctx.store });
  registerApiGate(app, ctx.config);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const issues = error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      logWarn('http', 'validation failed', {
        requestId: request.id,
        method: request.method,
        url: request.url,
        issues: issues.slice(0, 10),
      });
      return reply.code(400).send({
        error: { code: 'validation_failed', message: 'Проверьте заполнение полей', details: { issues } },
      });
    }

    const failure = error as {
      statusCode?: number;
      code?: string;
      message?: string;
      details?: unknown;
    };

    // @fastify/rate-limit бросает Error только со statusCode=429 (без code):
    // приводим к стабильному конверту, заголовок Retry-After уже выставлен плагином.
    if (
      failure.statusCode === 429 ||
      (typeof failure.code === 'string' && failure.code.startsWith('FST_ERR_RATE_LIMIT'))
    ) {
      logWarn('http', 'rate limit exceeded', {
        requestId: request.id,
        method: request.method,
        url: request.url,
      });
      return reply.code(429).send({
        error: { code: 'rate_limited', message: 'Слишком много запросов. Повторите позже.' },
      });
    }

    const statusCode = typeof failure.statusCode === 'number' ? failure.statusCode : 500;
    const code = typeof failure.code === 'string' ? failure.code : 'error';
    if (statusCode >= 500) {
      logError('http', 'request failed', error, {
        requestId: request.id,
        method: request.method,
        url: request.url,
      });
      return reply.code(500).send({
        error: { code: 'internal_error', message: 'Внутренняя ошибка сервера' },
      });
    }

    logWarn('http', 'request rejected', {
      requestId: request.id,
      method: request.method,
      url: request.url,
      statusCode,
      code,
    });
    return reply.code(statusCode).send({
      error: {
        code,
        message: failure.message ?? 'Ошибка запроса',
        ...(failure.details === undefined ? {} : { details: failure.details }),
      },
    });
  });

  app.get('/api/health', async () => {
    const counts = ctx.store.counts();
    return {
      ok: true,
      name: 'ai-teacher-server',
      version: '0.1.0',
      uptimeSec: Math.round(process.uptime()),
      db: { driver: ctx.store.driver },
      counts,
    };
  });

  registerTreeRoutes(app, ctx);
  registerNodeRoutes(app, ctx);
  registerProgressRoutes(app, ctx);
  registerSearchRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerMeRoutes(app, ctx);
  registerAdminRoutes(app, ctx);

  const webDist = ctx.config.webDist;
  if (existsSync(webDist)) {
    const indexPath = join(webDist, 'index.html');
    const buildId = existsSync(indexPath)
      ? `${Math.round(statSync(indexPath).mtimeMs)}-${statSync(indexPath).size}`
      : 'dev';

    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
      serve: false,
    });

    app.get('/reset-cache', async (_request, reply) => {
      return reply
        .code(302)
        .header('Clear-Site-Data', '"cache"')
        .header('Cache-Control', 'no-store')
        .header('Location', `/?v=${buildId}`)
        .send();
    });

    app.get('/*', async (request, reply) => {
      // query-string не должен превращать `/apix` в «неизвестный API-роут».
      const path = request.url.split('?')[0] ?? '';
      if (path === '/api' || path.startsWith('/api/')) {
        return reply.code(404).send({ error: { code: 'not_found', message: 'Маршрут не найден' } });
      }
      const params = request.params as Record<string, string | undefined>;
      const raw = params['*'] ?? '';
      const relative = raw.replace(/^\/+/, '');
      if (relative.includes('..')) {
        return reply.code(400).send({ error: { code: 'bad_path', message: 'Некорректный путь' } });
      }
      const candidate = join(webDist, relative);
      if (relative !== '' && existsSync(candidate) && statSync(candidate).isFile()) {
        if (relative.startsWith('assets/')) {
          return reply.sendFile(relative, { maxAge: '365d', immutable: true });
        }
        if (relative.endsWith('.html')) {
          return reply
            .header('Cache-Control', 'no-store, no-cache, must-revalidate')
            .sendFile(relative, { cacheControl: false });
        }
        return reply.sendFile(relative, { maxAge: '1d' });
      }
      reply
        .header('Cache-Control', 'no-store, no-cache, must-revalidate')
        .header('Pragma', 'no-cache')
        .header('X-Build', buildId);
      return reply.sendFile('index.html', { cacheControl: false });
    });

    logInfo('static', 'frontend dist подключён', { root: webDist, buildId });
  } else {
    app.setNotFoundHandler((request, reply) => {
      logWarn('http', 'route not found', { requestId: request.id, method: request.method, url: request.url });
      return reply.code(404).send({ error: { code: 'not_found', message: 'Маршрут не найден' } });
    });
    logInfo('static', 'web/dist отсутствует — API работает без фронтенда', { root: webDist });
  }

  return app;
}
