/**
 * Smoke-тест CLI batch-patch (T8.1): автоматическая проверка флагов,
 * exit code и DRY-RUN через настоящий HTTP-путь.
 *
 * Принципы:
 * - простые отказы (--help, --db, лимит 50, --apply без --yes, битый JSON)
 *   запускаются sync-процессом и не требуют сети;
 * - DRY-RUN проверяется на тестовом Fastify-инстансе на эфемерном порту
 *   с БД `:memory:` — живой сервер и `data/app.db` не затрагиваются;
 * - для HTTP-кейса используется асинхронный spawn: `spawnSync` заблокировал
 *   бы event loop процесса-теста, и in-process сервер не успел бы ответить.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'batch-patch.mjs');
const TOKEN = 'cli-smoke-token';
/** Заведомо закрытый порт: если CLI попытается в сеть, тест это заметит. */
const UNREACHABLE = 'http://127.0.0.1:9';

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: TOKEN,
    dbFile: ':memory:',
    // Заведомо несуществующий путь: статический фронтенд в тесте не нужен.
    webDist: join(tmpdir(), `ai-teacher-cli-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(id: string, title: string): NodeInput {
  return {
    id,
    branchId: 'br',
    title,
    summary: `Описание ${id}`,
    contentMd: `# Теория ${id}`,
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    quiz: [],
  };
}

function makeOperations(count: number, id = 'cli-node', version = 1) {
  return {
    items: Array.from({ length: count }, (_, index) => ({
      id: index === 0 ? id : `${id}-${index + 1}`,
      version,
      fields: { title: `Заголовок ${index + 1}` },
    })),
  };
}

/** Sync-запуск CLI: только сценарии, которым сеть не нужна. */
function runCliSync(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/** Async-запуск CLI: обязателен, когда в этом же процессе работает тестовый сервер. */
function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return new Promise<{ status: number; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', rejectRun);
    child.on('close', (code) => resolveRun({ status: code ?? -1, stdout, stderr }));
  });
}

describe('CLI batch-patch: флаги и отказы без сети', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-teacher-cli-'));
  });

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('--help печатает справку и выходит с кодом 0', () => {
    const result = runCliSync(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Использование');
    expect(result.stdout).toContain('--apply');
    expect(result.stdout).toContain('--db');
    expect(result.stderr).toBe('');
  });

  it('--db отвергается с кодом 1: прямой доступ к БД запрещён', () => {
    const result = runCliSync(['--db', 'data/app.db']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Флаги БД запрещены');
    expect(result.stderr).toContain('--apply');
  });

  it('51 операция отвергается до запроса к серверу (лимит 50, Q9)', () => {
    const file = join(dir, 'ops-51.json');
    writeFileSync(file, JSON.stringify(makeOperations(51)), 'utf8');

    const result = runCliSync(['--file', file], {
      SKILL_TREE_URL: UNREACHABLE,
      ADMIN_TOKEN: TOKEN,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('слишком много операций: 51 > 50');
    // Сеть не использовалась: до сетевого шага CLI не дошёл.
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain('сервер недоступен');
  });

  it('--apply без --yes в неинтерактивном режиме выходит с кодом 1', () => {
    const result = runCliSync(['--apply'], {
      SKILL_TREE_URL: UNREACHABLE,
      ADMIN_TOKEN: TOKEN,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('для --apply в неинтерактивном режиме нужен --yes');
    expect(result.stdout).toBe('');
  });

  it('структурно невалидный JSON отвергается без запроса к сети', () => {
    const file = join(dir, 'broken.json');
    writeFileSync(file, '{ "items": [ { "id": ', 'utf8');

    const result = runCliSync(['--file', file], {
      SKILL_TREE_URL: UNREACHABLE,
      ADMIN_TOKEN: TOKEN,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('вход не является JSON');
    // До сетевого шага CLI не дошёл: стартовой строки DRY-RUN нет.
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain('сервер недоступен');
  });
});

describe('CLI batch-patch: DRY-RUN через тестовый сервер', () => {
  let app: FastifyInstance;
  let store: Store;
  let dir: string;
  let opsFile: string;
  let baseUrl: string;
  const requests: Array<{ url: string; body: unknown; token: string | undefined }> = [];

  beforeAll(async () => {
    setLogLevel('silent');

    dir = mkdtempSync(join(tmpdir(), 'ai-teacher-cli-http-'));
    opsFile = join(dir, 'ops.json');
    writeFileSync(
      opsFile,
      JSON.stringify({
        items: [{ id: 'cli-node', version: 1, fields: { title: 'Обновлено из CLI' } }],
      }),
      'utf8',
    );

    const config = makeConfig();
    store = openStore(config);
    store.upsertBranch({
      id: 'br',
      title: 'Ветвь',
      icon: '',
      color: '#e8b15c',
      description: null,
      positionX: 0,
      positionY: 0,
      requiredLevel: 1,
      status: 'published',
      sortOrder: 0,
    });
    store.upsertNode(makeNode('cli-node', 'Исходный заголовок'));

    app = await buildApp({ config, store } as AppContext);
    // Фиксируем фактические запросы CLI: URL, тело и админ-заголовок.
    app.addHook('preHandler', async (request) => {
      requests.push({
        url: request.url,
        body: request.body,
        token: typeof request.headers['x-admin-token'] === 'string'
          ? request.headers['x-admin-token']
          : undefined,
      });
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (store) store.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('по умолчанию делает DRY-RUN: шлёт dryRun=true и не меняет данные', async () => {
    const result = await runCli(['--file', opsFile], {
      SKILL_TREE_URL: baseUrl,
      ADMIN_TOKEN: TOKEN,
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('DRY-RUN: 1 операций');
    expect(result.stdout).toContain('cli-node: v1 → v2');
    expect(result.stdout).toContain('данные не изменены');

    // Сервер получил именно dry-run запрос с админ-токеном.
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: '/api/admin/nodes/batch-text',
      token: TOKEN,
      body: {
        dryRun: true,
        items: [{ id: 'cli-node', version: 1, fields: { title: 'Обновлено из CLI' } }],
      },
    });

    // Ни одной записи: версия и заголовок прежние.
    expect(store.getNode('cli-node')).toMatchObject({
      title: 'Исходный заголовок',
      version: 1,
    });
  });
});
