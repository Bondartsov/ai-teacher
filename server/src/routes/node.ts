/**
 * Страница узла: полное содержимое и квиз.
 *
 * Опубликованный узел доступен всем. draft/soon отдаются только при
 * админ-доступе (валидный `X-Admin-Token` ИЛИ сессия пользователя с ролью
 * admin — см. `isAdminRequest` в `server/src/auth.ts`), иначе 404
 * (не раскрываем существование черновика).
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { isAdminRequest } from '../auth';
import { toNodeDetail, type NodeRow, type Store } from '../db';
import { logInfo } from '../logger';
import { resolveNodeId } from '../reorder';

const ParamsSchema = z.object({
  id: z.string().min(1).max(64),
});

/** Fallback на алиас: старый URL продолжает открывать узел с новым ID. */
function findByAlias(store: Store, id: string): NodeRow | undefined {
  const actual = resolveNodeId(store, id);
  return actual === id ? undefined : store.getNode(actual);
}

export function registerNodeRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/node/:id', async (request, reply) => {
    const { id } = ParamsSchema.parse(request.params);
    let row = ctx.store.getNode(id);
    if (!row) {
      row = findByAlias(ctx.store, id);
      if (row) {
        logInfo('node', 'alias resolved', { requestId: request.id });
      }
    }
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Узел не найден' } });
    }

    const admin = isAdminRequest(ctx.config, request);
    const branch = ctx.store.getBranch(row.branchId);
    // Публичный узел под черновой/скоро-ветвью не существует для читателя.
    if (!admin && (row.status !== 'published' || !branch || branch.status !== 'published')) {
      logInfo('node', 'hidden node requested', {
        requestId: request.id,
        nodeId: id,
        status: row.status,
        branchStatus: branch?.status ?? 'missing',
      });
      return reply.code(404).send({ error: { code: 'not_found', message: 'Узел не найден' } });
    }

    // ETag привязан к версии записи: версия меняется при каждом сохранении,
    // поэтому 304 возможен только когда контент действительно не менялся.
    const etag = `"node-${row.id}-${row.version}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'no-cache');

    const clientEtags = request.headers['if-none-match'];
    if (
      typeof clientEtags === 'string' &&
      clientEtags.split(',').map((value) => value.trim()).includes(etag)
    ) {
      return reply.code(304).send();
    }

    return toNodeDetail(row, branch?.status ?? 'published');
  });
}
