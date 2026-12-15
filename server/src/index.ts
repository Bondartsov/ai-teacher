/**
 * Точка входа сервера: конфигурация, БД, сид, Fastify, graceful shutdown.
 *
 * Порядок важен: сначала открываем БД и подключаем журнал логов, затем
 * применяем сид (только если база пустая), затем поднимаем HTTP.
 */

import { buildApp } from './app';
import { loadConfig } from './config';
import { openStore } from './db';
import { attachLogSink, logError, logInfo, logWarn, setLogLevel } from './logger';
import { seedIfEmpty } from './seed';

async function main(): Promise<void> {
  const config = loadConfig();
  setLogLevel(config.logLevel);
  for (const warning of config.warnings) {
    logWarn('config', warning);
  }

  const store = openStore(config);
  attachLogSink((entry) => store.insertLog(entry));
  logInfo('db', 'database opened', { driver: store.driver, file: config.dbFile });
  try {
    const purged = store.purgeExpiredSessions();
    if (purged > 0) {
      logInfo('db', 'stale sessions purged at startup', { count: purged });
    }
  } catch (error) {
    logWarn('db', 'session purge at startup failed', {
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  const seedResult = seedIfEmpty(store);
  if (seedResult.seeded) {
    logInfo('seed', 'seed applied', {
      branches: seedResult.branches,
      nodes: seedResult.nodes,
      achievements: seedResult.achievements,
    });
  } else {
    logInfo('seed', 'seed skipped: database is not empty', {
      branches: seedResult.branches,
      nodes: seedResult.nodes,
    });
  }

  const app = await buildApp({ config, store });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logInfo('server', 'shutting down', { signal });
    try {
      await app.close();
    } finally {
      store.close();
    }
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: config.port, host: config.host });
  logInfo('server', 'listening', {
    port: config.port,
    host: config.host,
    url: `http://localhost:${config.port}`,
    adminEnabled: config.adminToken !== '',
  });
}

main().catch((error: unknown) => {
  logError('server', 'startup failed', error);
  process.exitCode = 1;
});
