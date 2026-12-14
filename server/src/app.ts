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
import { DEFAULT_CORS_HOSTS, parseHostList, type Config } from './config';
import type { Store } from './db';
import { logError, logInfo, logWarn, logger } from './logger';
import { registerAdminRoutes } from './routes/admin';
import { registerNodeRoutes } from './routes/node';
import { registerProgressRoutes } from './routes/progress';
import { registerSearchRoutes } from './routes/search';
import { registerTreeRoutes } from './routes/tree';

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

/** Создаёт и настраивает Fastify-приложение. */
export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    trustProxy: false,
  }) as unknown as FastifyInstance;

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
