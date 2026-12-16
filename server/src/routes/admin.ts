/**
 * Админ-API: CRUD веток/узлов/достижений, валидация, экспорт/импорт,
 * управление прогрессом и чтение журнала логов.
 *
 * Доступ к маршрутам — по `X-Admin-Token` (timing-safe сравнение) ИЛИ по
 * сессии пользователя с ролью admin (см. `adminGuard`/`isAdminRequest` в
 * `server/src/auth.ts`). Валидация входных данных — zod; ссылочная
 * целостность (branchId, requires, циклы) проверяется до записи.
 */

import {
  QUIZ_EXPLANATION_MAX,
  QUIZ_HINT_MAX,
  QUIZ_MAX_ITEMS,
  QUIZ_MAX_OPTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_MIN_ITEMS,
  QUIZ_MIN_OPTIONS,
  QUIZ_OPTION_MAX,
  QUIZ_Q_MAX,
  emptyProgress,
  type Achievement,
  type Branch,
} from '@skill-tree/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { adminGuard } from '../auth';
import {
  nodeInputFromDetail,
  toNodeDetail,
  type AchievementInput,
  type BranchInput,
  type NodeInput,
  type NodeRow,
  type Store,
} from '../db';
import { logInfo, logWarn } from '../logger';
import { ReorderError, reorderNodes } from '../reorder';
import { registerAdminUserRoutes } from './admin-users';
import { matchesNodeQuery } from './search';
import { validateGraph, type ValidationReport } from '../validate';

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

class ImportValidationError extends Error {
  constructor(readonly report: ValidationReport) {
    super('Импорт отклонён валидатором');
    this.name = 'ImportValidationError';
  }
}

const IdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'ID: латиница, цифры, дефис, подчёркивание');

const StatusSchema = z.enum(['draft', 'published', 'soon']);

const QuizSchema = z
  .object({
    id: IdSchema,
    type: z.enum(['single', 'multi', 'checklist']),
    q: z.string().min(1).max(QUIZ_Q_MAX),
    options: z.array(z.string().min(1).max(QUIZ_OPTION_MAX)).max(QUIZ_MAX_OPTIONS).optional(),
    answer: z.union([z.number().int(), z.array(z.number().int())]).optional(),
    items: z.array(z.string().min(1).max(QUIZ_OPTION_MAX)).max(QUIZ_MAX_ITEMS).optional(),
    hint: z.string().max(QUIZ_HINT_MAX).optional(),
    explanation: z.string().max(QUIZ_EXPLANATION_MAX).optional(),
  })
  .strict()
  .superRefine((quiz, ctx) => {
    if (quiz.type === 'single') {
      const options = quiz.options ?? [];
      if (options.length < QUIZ_MIN_OPTIONS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: `single: нужно минимум ${QUIZ_MIN_OPTIONS} варианта` });
      }
      if (typeof quiz.answer !== 'number' || quiz.answer < 0 || quiz.answer >= options.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['answer'], message: 'single: answer — индекс существующего варианта' });
      }
    } else if (quiz.type === 'multi') {
      const options = quiz.options ?? [];
      const answers = Array.isArray(quiz.answer) ? quiz.answer : [];
      if (options.length < QUIZ_MIN_OPTIONS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: `multi: нужно минимум ${QUIZ_MIN_OPTIONS} варианта` });
      }
      if (answers.length === 0 || answers.some((index) => index < 0 || index >= options.length)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['answer'], message: 'multi: answer — непустой массив индексов вариантов' });
      }
    } else {
      const items = quiz.items ?? [];
      const answers = Array.isArray(quiz.answer) ? quiz.answer : [];
      if (items.length < QUIZ_MIN_ITEMS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['items'], message: 'checklist: нужен минимум один пункт' });
      }
      if (answers.length === 0 || answers.some((index) => index < 0 || index >= items.length)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['answer'], message: 'checklist: answer — индексы верных пунктов' });
      }
    }
  });

const BranchBody = z
  .object({
    id: IdSchema,
    title: z.string().min(1).max(200),
    icon: z.string().max(16).default(''),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'color: ожидается #RRGGBB')
      .default('#e8b15c'),
    description: z.string().max(2000).nullable().default(null),
    positionX: z.number().finite(),
    positionY: z.number().finite(),
    requiredLevel: z.number().int().min(1).max(100),
    status: StatusSchema,
    sortOrder: z.number().int().min(0).max(1000),
  })
  .strict();

const NodeFields = z.object({
  id: IdSchema,
  branchId: IdSchema,
  title: z.string().min(1).max(300),
  summary: z.string().max(2000).nullable().default(null),
  contentMd: z.string().max(200_000).default(''),
  practiceMd: z.string().max(100_000).default(''),
  resourcesMd: z.string().max(100_000).default(''),
  tier: z.number().int().min(1).max(100),
  xp: z.number().int().min(1).max(1000),
  requires: z.array(IdSchema).max(50).default([]),
  requiredLevel: z.number().int().min(1).max(100),
  positionX: z.number().finite(),
  positionY: z.number().finite(),
  status: StatusSchema,
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  achievementId: IdSchema.nullable().default(null),
  quiz: z.array(QuizSchema).max(QUIZ_MAX_QUESTIONS).default([]),
});

const NodeBody = NodeFields.strict().refine(
  (node) => new Set(node.requires).size === node.requires.length,
  {
    message: 'requires содержит дубликаты',
    path: ['requires'],
  },
);

/**
 * Общая форма редактируемых полей узла — используется PATCH и массовым
 * batch-text. Default'ы из NodeFields здесь не применяются: отсутствующее
 * поле означает «не менять».
 */
const NodePatchFieldsSchema = NodeFields.omit({ id: true }).partial();

/**
 * PATCH: те же поля NodeBody, но все необязательные; `version` — ожидаемая
 * версия для оптимистичной блокировки. `id` меняется только reorder'ом,
 * поэтому в патч не входит. Хотя бы одно поле, кроме version, обязательно.
 */
const NodePatchBody = NodePatchFieldsSchema.extend({ version: z.number().int().min(1) })
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== 'version'), {
    message: 'PATCH: нужно хотя бы одно поле узла',
    path: [],
  })
  .refine(
    (patch) =>
      patch.requires === undefined || new Set(patch.requires).size === patch.requires.length,
    {
      message: 'requires содержит дубликаты',
      path: ['requires'],
    },
  );

/**
 * Массовая правка текстов (T5.1): до 50 узлов за запрос (решение Q9).
 * Поля — подмножество PATCH-схемы, версия обязательна для каждого узла.
 * Одна транзакция: конфликт любой строки откатывает всю пачку.
 */
const BatchTextFieldsSchema = NodePatchFieldsSchema.pick({
  title: true,
  summary: true,
  contentMd: true,
  practiceMd: true,
  resourcesMd: true,
  quiz: true,
})
  .strict()
  .refine((fields) => Object.keys(fields).length > 0, {
    message: 'Нужно хотя бы одно текстовое поле',
    path: ['fields'],
  });

const BatchTextBody = z
  .object({
    items: z
      .array(
        z
          .object({
            id: IdSchema,
            version: z.number().int().min(1),
            fields: BatchTextFieldsSchema,
          })
          .strict(),
      )
      .min(1)
      .max(50),
    /**
     * T8.1: предварительная проверка пачки без записи. Используется CLI
     * batch-patch (режим по умолчанию), чтобы не дублировать правила
     * валидации на клиенте.
     */
    dryRun: z.boolean().default(false),
  })
  .strict();

/** Тело перестановки узлов: только объявленные контрактом поля. */
const ReorderBody = z
  .object({
    branchId: IdSchema,
    orderedIds: z.array(IdSchema).min(1).max(5000),
    renameIds: z.boolean().default(true),
    dryRun: z.boolean().default(false),
  })
  .strict();

const AchievementBody = z
  .object({
    id: IdSchema,
    title: z.string().min(1).max(200),
    description: z.string().max(2000).nullable().default(null),
    icon: z.string().max(16).nullable().default(null),
    conditionJson: z
      .string()
      .max(2000)
      .refine((value) => {
        try {
          JSON.parse(value);
          return true;
        } catch {
          return false;
        }
      }, 'conditionJson: ожидается валидный JSON'),
    hidden: z.number().int().min(0).max(1).default(0),
  })
  .strict();

const BundleSchema = z
  .object({
    version: z.number().int().optional(),
    exportedAt: z.string().max(64).optional(),
    branches: z.array(BranchBody),
    nodes: z.array(NodeBody),
    achievements: z.array(AchievementBody),
  })
  .strict();

const ImportBodySchema = z.union([
  z
    .object({
      mode: z.enum(['merge', 'replace']),
      data: BundleSchema,
    })
    .strict(),
  BundleSchema.extend({ mode: z.enum(['merge', 'replace']) }).strict(),
]);

const IdParams = z.object({ id: IdSchema });

/** Параметры ревизии и тело отката с ожидаемой версией (как в PATCH). */
const RevisionParams = z.object({
  id: IdSchema,
  version: z.coerce.number().int().min(1),
});
const RestoreBody = z.object({ version: z.number().int().min(1) }).strict();

/** Админский поиск по всем текстам узла (practice/resources/quiz_json включительно). */
const AdminNodesQuery = z.object({ q: z.string().max(120).optional() }).strict();

const LogsQuery = z.object({
  level: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).optional(),
  module: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

function assertUniqueIds(ids: string[], label: string): void {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  if (duplicates.size > 0) {
    throw new HttpError(400, 'duplicate_id', `Дубликаты ${label}: ${[...duplicates].join(', ')}`);
  }
}

function toBranchInput(row: Branch): BranchInput {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    color: row.color,
    description: row.description,
    positionX: row.positionX,
    positionY: row.positionY,
    requiredLevel: row.requiredLevel,
    status: row.status,
    sortOrder: row.sortOrder,
  };
}

function toAchievementInput(row: Achievement): AchievementInput {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    icon: row.icon,
    conditionJson: row.conditionJson,
    hidden: row.hidden,
  };
}

function toNodeInput(row: NodeRow): NodeInput {
  const detail = toNodeDetail(row);
  return {
    id: detail.id,
    branchId: detail.branchId,
    title: detail.title,
    summary: detail.summary,
    contentMd: detail.contentMd,
    practiceMd: detail.practiceMd,
    resourcesMd: detail.resourcesMd,
    tier: detail.tier,
    xp: detail.xp,
    requires: detail.requires,
    requiredLevel: detail.requiredLevel,
    positionX: detail.positionX,
    positionY: detail.positionY,
    status: detail.status,
    sortOrder: detail.sortOrder,
    achievementId: detail.achievementId,
    quiz: detail.quiz,
  };
}

function buildBundle(store: Store): {
  version: number;
  exportedAt: string;
  branches: BranchInput[];
  nodes: NodeInput[];
  achievements: AchievementInput[];
} {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    branches: store.listBranches().map(toBranchInput),
    nodes: store.listNodes().map(toNodeInput),
    achievements: store.listAchievements().map(toAchievementInput),
  };
}

/** Проверяет ссылки и циклы перед записью узла. */
function assertPublishable(input: NodeInput): void {
  if (input.status !== 'published') return;
  if (input.contentMd.trim() === '') {
    throw new HttpError(400, 'publish_incomplete', 'Нельзя опубликовать узел без теории');
  }
  if (input.quiz.length === 0) {
    throw new HttpError(400, 'publish_incomplete', 'Нельзя опубликовать узел без квиза');
  }
}

function assertNodeReferences(store: Store, input: NodeInput): void {
  if (!store.getBranch(input.branchId)) {
    throw new HttpError(400, 'broken_branch', `Ветка «${input.branchId}» не существует`);
  }
  if (input.achievementId !== null && !store.getAchievement(input.achievementId)) {
    throw new HttpError(400, 'broken_achievement', `Достижение «${input.achievementId}» не существует`);
  }
  for (const requiredId of input.requires) {
    if (requiredId === input.id) {
      throw new HttpError(400, 'cycle', 'Узел не может требовать сам себя');
    }
    if (!store.getNode(requiredId)) {
      throw new HttpError(400, 'broken_requires', `requires ссылается на несуществующий узел «${requiredId}»`);
    }
  }

  // Цикл, если какой-то из requires транзитивно требует текущий узел.
  const visited = new Set<string>();
  const stack = [...input.requires];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || visited.has(current)) {
      continue;
    }
    visited.add(current);
    if (current === input.id) {
      throw new HttpError(400, 'cycle', 'Новые requires создают цикл зависимостей');
    }
    const row = store.getNode(current);
    if (row) {
      stack.push(...toNodeDetail(row).requires);
    }
  }
}

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.register(
    async (scope) => {
      // Брутфорс токена: собственный счётчик на ВСЕ админ-роуты.
      // @fastify/rate-limit уже выставил свои onRoute-хуки до registration
      // этого scope, поэтому общий onRoute здесь не работает.
      const hits = new Map<string, { count: number; resetAt: number }>();
      scope.addHook('onRequest', async (request, reply) => {
        const now = Date.now();
        if (hits.size > 500) {
          for (const [ip, hit] of hits) {
            if (hit.resetAt <= now) hits.delete(ip);
          }
        }
        const entry = hits.get(request.ip);
        if (!entry || entry.resetAt <= now) {
          hits.set(request.ip, { count: 1, resetAt: now + 60_000 });
          return;
        }
        entry.count += 1;
        if (entry.count > 60) {
          reply.header('Retry-After', '60');
          return reply.code(429).send({
            error: { code: 'rate_limited', message: 'Слишком много запросов. Повторите позже.' },
          });
        }
      });
      scope.addHook('preHandler', adminGuard(ctx.config));

      // ---- Пользователи (волна 3): тот же guard и rate-limit scope ----
      registerAdminUserRoutes(scope, ctx);

      // ---- Ветки ----
      scope.get('/branches', async () => ({ branches: ctx.store.listBranches() }));

      scope.post('/branches', async (request, reply) => {
        const input = BranchBody.parse(request.body);
        if (ctx.store.getBranch(input.id)) {
          throw new HttpError(409, 'conflict', `Ветка «${input.id}» уже существует`);
        }
        ctx.store.upsertBranch(input);
        logInfo('admin', 'branch created', { requestId: request.id, branchId: input.id });
        return reply.code(201).send(ctx.store.getBranch(input.id));
      });

      scope.put('/branches/:id', async (request) => {
        const { id } = IdParams.parse(request.params);
        const input = BranchBody.parse(request.body);
        if (input.id !== id) {
          throw new HttpError(400, 'id_mismatch', 'id в теле не совпадает с id в пути');
        }
        ctx.store.upsertBranch(input);
        logInfo('admin', 'branch updated', { requestId: request.id, branchId: id });
        return ctx.store.getBranch(id);
      });

      scope.delete('/branches/:id', async (request, reply) => {
        const { id } = IdParams.parse(request.params);
        if (!ctx.store.getBranch(id)) {
          throw new HttpError(404, 'not_found', `Ветка «${id}» не найдена`);
        }
        const nodeCount = ctx.store.listNodes({ branchId: id }).length;
        if (nodeCount > 0) {
          return reply.code(400).send({
            error: {
              code: 'branch_not_empty',
              message: `В ветви ${nodeCount} узлов. Сначала удалите или перенесите узлы.`,
              details: { nodeCount },
            },
          });
        }
        const removed = ctx.store.deleteBranch(id);
        logInfo('admin', 'branch deleted', { requestId: request.id, branchId: id, removed });
        return { ok: true, id };
      });

      // ---- Узлы ----
      scope.get('/nodes', async (request) => {
        const { q } = AdminNodesQuery.parse(request.query ?? {});
        const needle = (q ?? '').trim().toLowerCase();
        const rows = ctx.store.listNodes();
        const matched = needle ? rows.filter((row) => matchesNodeQuery(row, needle)) : rows;
        return { nodes: matched.map((row) => toNodeDetail(row)) };
      });

      scope.post('/nodes', async (request, reply) => {
        const input = NodeBody.parse(request.body);
        // Мутация и её ревизия — одна транзакция (T6.2).
        const created = ctx.store.runInTransaction(() => {
          assertPublishable(input);
          if (ctx.store.getNode(input.id)) {
            throw new HttpError(409, 'conflict', `Узел «${input.id}» уже существует`);
          }
          assertNodeReferences(ctx.store, input);
          ctx.store.upsertNode(input, undefined, 'create');
          return toNodeDetail(assertNodeExists(ctx.store, input.id));
        });
        logInfo('admin', 'node created', { requestId: request.id, nodeId: input.id });
        return reply.code(201).send(created);
      });

      /**
       * Массовая правка текстов (T5.1). Все элементы пишутся в одной
       * транзакции: любой конфликт версии/валидации откатывает пачку целиком.
       */
      scope.post('/nodes/batch-text', async (request, reply) => {
        const { items, dryRun } = BatchTextBody.parse(request.body);
        assertUniqueIds(
          items.map((item) => item.id),
          'узлов в пачке',
        );

        // T8.1: dry-run использует ту же zod-схему и те же проверки, что и
        // запись, но не вызывает patchNode — ни строки в БД не меняется.
        if (dryRun) {
          const preview = items.map((item) => {
            const current = ctx.store.getNode(item.id);
            if (!current) {
              throw new HttpError(404, 'not_found', `Узел «${item.id}» не найден`);
            }
            if (item.version !== current.version) {
              throw batchConflict(item.id, current);
            }
            const merged: NodeInput = { ...toNodeInput(current), ...item.fields };
            assertPublishable(merged);
            assertNodeReferences(ctx.store, merged);
            return {
              id: item.id,
              version: current.version,
              nextVersion: current.version + 1,
              fields: Object.keys(item.fields),
            };
          });

          logInfo('admin', 'batch text dry-run', {
            requestId: request.id,
            count: preview.length,
            items: items.length,
          });
          return reply.code(200).send({ ok: true, dryRun: true, count: preview.length, preview });
        }

        const updated = ctx.store.runInTransaction(() =>
          items.map((item) => {
            const current = ctx.store.getNode(item.id);
            if (!current) {
              throw new HttpError(404, 'not_found', `Узел «${item.id}» не найден`);
            }
            if (item.version !== current.version) {
              throw batchConflict(item.id, current);
            }
            const merged: NodeInput = { ...toNodeInput(current), ...item.fields };
            assertPublishable(merged);
            assertNodeReferences(ctx.store, merged);
            if (ctx.store.patchNode(merged, item.version, undefined, 'batch') === 0) {
              throw batchConflict(item.id, assertNodeExists(ctx.store, item.id));
            }
            return toNodeDetail(assertNodeExists(ctx.store, item.id));
          }),
        );

        logInfo('admin', 'batch text updated', {
          requestId: request.id,
          count: updated.length,
          items: items.length,
        });
        return reply.code(200).send({ ok: true, count: updated.length, updated });
      });

      scope.put('/nodes/:id', async (request) => {
        const { id } = IdParams.parse(request.params);
        const input = NodeBody.parse(request.body);
        if (input.id !== id) {
          throw new HttpError(400, 'id_mismatch', 'id в теле не совпадает с id в пути');
        }
        ctx.store.runInTransaction(() => {
          assertPublishable(input);
          assertNodeReferences(ctx.store, input);
          ctx.store.upsertNode(input, undefined, 'update');
        });
        logInfo('admin', 'node updated', { requestId: request.id, nodeId: id });
        return toNodeInput(assertNodeExists(ctx.store, id));
      });

      /**
       * Частичное сохранение с оптимистичной блокировкой. PUT выше остаётся
       * для обратной совместимости (полная замена без версии); PATCH требует
       * ожидаемую version и на несовпадении отдаёт 409 VERSION_CONFLICT.
       */
      scope.patch('/nodes/:id', async (request) => {
        const { id } = IdParams.parse(request.params);
        const body = NodePatchBody.parse(request.body);
        const current = assertNodeExists(ctx.store, id);
        if (body.version !== current.version) {
          throw versionConflict(current);
        }

        const { version, ...patch } = body;
        const merged: NodeInput = { ...toNodeInput(current), ...patch };
        const changed = ctx.store.runInTransaction(() => {
          assertPublishable(merged);
          assertNodeReferences(ctx.store, merged);
          return ctx.store.patchNode(merged, version, undefined, 'patch');
        });
        if (changed === 0) {
          // Версию изменили между чтением и записью — отдаём актуальное состояние.
          throw versionConflict(assertNodeExists(ctx.store, id));
        }

        logInfo('admin', 'node patched', {
          requestId: request.id,
          nodeId: id,
          version: version + 1,
          fields: Object.keys(patch),
        });
        return toNodeDetail(assertNodeExists(ctx.store, id));
      });

      // ---- История правок (T6.3) ----
      scope.get('/nodes/:id/revisions', async (request) => {
        const { id } = IdParams.parse(request.params);
        assertNodeExists(ctx.store, id);
        return { items: ctx.store.listRevisions(id) };
      });

      scope.post('/nodes/:id/revisions/:version/restore', async (request) => {
        const { id, version } = RevisionParams.parse(request.params);
        const { version: expectedVersion } = RestoreBody.parse(request.body ?? {});
        assertNodeExists(ctx.store, id);
        const revision = ctx.store.getRevision(id, version);
        if (!revision) {
          throw new HttpError(404, 'not_found', `Ревизия ${version} узла «${id}» не найдена`);
        }
        const current = assertNodeExists(ctx.store, id);
        if (expectedVersion !== current.version) {
          throw versionConflict(current);
        }
        // Откат — такая же мутация графа: проверяем публикацию и ссылки,
        // чтобы старый снимок не вернул битую ветку или пустой published-узел.
        const snapshotInput: NodeInput = { ...nodeInputFromDetail(revision.snapshot), id };
        assertPublishable(snapshotInput);

        const changed = ctx.store.runInTransaction(() => {
          assertNodeReferences(ctx.store, snapshotInput);
          return ctx.store.restoreRevision(id, version, expectedVersion);
        });
        if (changed === 0) {
          throw versionConflict(assertNodeExists(ctx.store, id));
        }

        const saved = assertNodeExists(ctx.store, id);
        logInfo('admin', 'node revision restored', {
          requestId: request.id,
          nodeId: id,
          version,
          newVersion: saved.version,
        });
        return toNodeDetail(saved);
      });

      scope.delete('/nodes/:id', async (request, reply) => {
        const { id } = IdParams.parse(request.params);
        if (!ctx.store.getNode(id)) {
          throw new HttpError(404, 'not_found', `Узел «${id}» не найден`);
        }
        const dependents = ctx.store
          .listNodes()
          .filter((row) => toNodeDetail(row).requires.includes(id))
          .map((row) => row.id);
        if (dependents.length > 0) {
          return reply.code(409).send({
            error: {
              code: 'node_in_use',
              message: 'Узел требуется другими узлами. Сначала перенастройте их requires.',
              details: { nodeIds: dependents },
            },
          });
        }
        const removed = ctx.store.deleteNode(id);
        logInfo('admin', 'node deleted', { requestId: request.id, nodeId: id, removed });
        return { ok: true, id };
      });

      // ---- Перестановка узлов ----
      scope.post(
        '/nodes/reorder',
        { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
        async (request, reply) => {
          const input = ReorderBody.parse(request.body);
          try {
            return reorderNodes(ctx.store, input);
          } catch (error) {
            if (error instanceof ReorderError && error.report) {
              logWarn('admin', 'reorder rejected by validator', {
                requestId: request.id,
                branchId: input.branchId,
                errors: error.report.counts.errors,
                warnings: error.report.counts.warnings,
              });
              return reply.code(400).send({
                error: {
                  code: 'validation_failed',
                  message: error.message,
                  details: { report: error.report },
                },
              });
            }
            throw error;
          }
        },
      );

      // ---- Достижения ----
      scope.get('/achievements', async () => ({ achievements: ctx.store.listAchievements() }));

      scope.post('/achievements', async (request, reply) => {
        const input = AchievementBody.parse(request.body);
        if (ctx.store.getAchievement(input.id)) {
          throw new HttpError(409, 'conflict', `Достижение «${input.id}» уже существует`);
        }
        ctx.store.upsertAchievement(input);
        logInfo('admin', 'achievement created', { requestId: request.id, achievementId: input.id });
        return reply.code(201).send(ctx.store.getAchievement(input.id));
      });

      scope.put('/achievements/:id', async (request) => {
        const { id } = IdParams.parse(request.params);
        const input = AchievementBody.parse(request.body);
        if (input.id !== id) {
          throw new HttpError(400, 'id_mismatch', 'id в теле не совпадает с id в пути');
        }
        ctx.store.upsertAchievement(input);
        logInfo('admin', 'achievement updated', { requestId: request.id, achievementId: id });
        return ctx.store.getAchievement(id);
      });

      scope.delete('/achievements/:id', async (request) => {
        const { id } = IdParams.parse(request.params);
        if (!ctx.store.getAchievement(id)) {
          throw new HttpError(404, 'not_found', `Достижение «${id}» не найдено`);
        }
        const removed = ctx.store.deleteAchievement(id);
        logInfo('admin', 'achievement deleted', { requestId: request.id, achievementId: id, removed });
        return { ok: true, id };
      });

      // ---- Валидация ----
      scope.post(
        '/validate',
        { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
        async (request) => {
          const report = validateGraph(
            ctx.store.listBranches(),
            ctx.store.listNodes(),
            ctx.store.listAchievements(),
          );
          logInfo('admin', 'validation completed', {
            requestId: request.id,
            ok: report.ok,
            errors: report.counts.errors,
            warnings: report.counts.warnings,
          });
          return { ...report, checkedAt: new Date().toISOString() };
        },
      );

      // ---- Экспорт / импорт ----
      scope.get('/export', async (request) => {
        const bundle = buildBundle(ctx.store);
        logInfo('admin', 'export completed', {
          requestId: request.id,
          branches: bundle.branches.length,
          nodes: bundle.nodes.length,
          achievements: bundle.achievements.length,
        });
        return bundle;
      });

      scope.post(
        '/import',
        {
          bodyLimit: 10 * 1024 * 1024,
          config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
        },
        async (request, reply) => {
          const parsed = ImportBodySchema.parse(request.body);
          const mode = parsed.mode;
          const data = 'data' in parsed ? parsed.data : parsed;

          assertUniqueIds(data.branches.map((branch) => branch.id), 'веток');
          assertUniqueIds(data.nodes.map((node) => node.id), 'узлов');
          assertUniqueIds(data.achievements.map((item) => item.id), 'достижений');

          const existingBranches = mode === 'merge' ? ctx.store.listBranches() : [];
          const existingNodes = mode === 'merge' ? ctx.store.listNodes() : [];
          const existingAchievements = mode === 'merge' ? ctx.store.listAchievements() : [];

          const branchIds = new Set([
            ...existingBranches.map((branch) => branch.id),
            ...data.branches.map((branch) => branch.id),
          ]);
          const nodeIds = new Set([
            ...existingNodes.map((node) => node.id),
            ...data.nodes.map((node) => node.id),
          ]);
          const achievementIds = new Set([
            ...existingAchievements.map((item) => item.id),
            ...data.achievements.map((item) => item.id),
          ]);

          for (const node of data.nodes) {
            if (!branchIds.has(node.branchId)) {
              throw new HttpError(400, 'broken_branch', `Узел «${node.id}»: ветка «${node.branchId}» отсутствует в импорте`);
            }
            for (const requiredId of node.requires) {
              if (!nodeIds.has(requiredId)) {
                throw new HttpError(400, 'broken_requires', `Узел «${node.id}»: requires «${requiredId}» отсутствует в импорте`);
              }
            }
            if (node.achievementId !== null && !achievementIds.has(node.achievementId)) {
              throw new HttpError(400, 'broken_achievement', `Узел «${node.id}»: достижение «${node.achievementId}» отсутствует в импорте`);
            }
          }

          try {
            const report = ctx.store.runInTransaction(() => {
              if (mode === 'replace') {
                ctx.store.db.exec('DELETE FROM nodes');
                ctx.store.db.exec('DELETE FROM branches');
                ctx.store.db.exec('DELETE FROM achievements');
                // Алиасы ссылаются на удалённые узлы — чистим вместе с деревом.
                ctx.store.db.exec('DELETE FROM node_id_aliases');
              }
              for (const branch of data.branches) {
                ctx.store.upsertBranch(branch);
              }
              for (const node of data.nodes) {
                // Импорт не должен обходить publish guard из CRUD.
                assertPublishable(node);
                ctx.store.upsertNode(node);
              }
              for (const achievement of data.achievements) {
                ctx.store.upsertAchievement(achievement);
              }
              const validation = validateGraph(
                ctx.store.listBranches(),
                ctx.store.listNodes(),
                ctx.store.listAchievements(),
              );
              if (!validation.ok) {
                throw new ImportValidationError(validation);
              }
              return validation;
            });

            logInfo('admin', 'import completed', {
              requestId: request.id,
              mode,
              branches: data.branches.length,
              nodes: data.nodes.length,
              achievements: data.achievements.length,
              warnings: report.counts.warnings,
            });
            return {
              ok: true,
              mode,
              imported: {
                branches: data.branches.length,
                nodes: data.nodes.length,
                achievements: data.achievements.length,
              },
              report,
            };
          } catch (error) {
            if (error instanceof ImportValidationError) {
              logWarn('admin', 'import rejected by validator', {
                requestId: request.id,
                mode,
                errors: error.report.counts.errors,
              });
              return reply.code(400).send({
                error: {
                  code: 'validation_failed',
                  message: 'Импорт отклонён: в данных есть ошибки',
                  details: { report: error.report },
                },
              });
            }
            throw error;
          }
        },
      );

      // ---- Прогресс ----
      scope.get('/progress', async () => ({ items: ctx.store.listProgress() }));

      scope.post('/progress/reset', async (request) => {
        const body = z
          .object({ userId: z.string().min(1).max(64).optional() })
          .strict()
          .parse(request.body ?? {});
        const now = new Date().toISOString();
        const removed = ctx.store.runInTransaction(() => {
          if (body.userId !== undefined) {
            const count = ctx.store.deleteProgress(body.userId);
            ctx.store.deleteQuizAttempts(body.userId);
            ctx.store.deleteActivityDays(body.userId);
            if (ctx.store.findUserById(body.userId) !== undefined) {
              ctx.store.saveProgress(
                body.userId,
                { ...emptyProgress(), resetAt: now, lastVisit: now },
                now,
              );
            }
            return count;
          }
          const affected = ctx.store.listProgress().map((record) => record.userId);
          const count = ctx.store.deleteProgress();
          ctx.store.deleteAllQuizAttempts();
          ctx.store.deleteAllActivityDays();
          for (const userId of affected) {
            if (ctx.store.findUserById(userId) !== undefined) {
              ctx.store.saveProgress(
                userId,
                { ...emptyProgress(), resetAt: now, lastVisit: now },
                now,
              );
            }
          }
          return count;
        });
        logInfo('admin', 'progress reset', {
          requestId: request.id,
          userId: body.userId ?? 'all',
          removed,
        });
        return { ok: true, removed };
      });

      // ---- Логи (стандарт logging-standard: доступ через API) ----
      scope.get(
        '/logs',
        { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
        async (request) => {
          const query = LogsQuery.parse(request.query ?? {});
          return { items: ctx.store.listLogs(query) };
        },
      );
    },
    { prefix: '/api/admin' },
  );
}

function assertNodeExists(store: Store, id: string): NodeRow {
  const row = store.getNode(id);
  if (!row) {
    throw new HttpError(404, 'not_found', `Узел «${id}» не найден`);
  }
  return row;
}

/** 409 с актуальной версией/временем: клиент покажет конфликт, но не перезапишет. */
function versionConflict(row: NodeRow): HttpError {
  return new HttpError(409, 'VERSION_CONFLICT', 'Запись изменена кем-то ещё', {
    version: row.version,
    updatedAt: row.updatedAt,
  });
}

/** Конфликт в пачке дополнительно помечается id узла. */
function batchConflict(id: string, row: NodeRow): HttpError {
  return new HttpError(409, 'VERSION_CONFLICT', `Узел «${id}»: запись изменена кем-то ещё`, {
    id,
    version: row.version,
    updatedAt: row.updatedAt,
  });
}
