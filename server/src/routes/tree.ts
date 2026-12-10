/**
 * Публичное дерево: ветки и узлы для карты.
 *
 * `/api/tree` отдаёт только published/soon и не включает markdown и квизы.
 * `/api/tree/full` — админский срез с полным содержимым.
 */

import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app';
import { adminGuard } from '../auth';
import { toNodeDetail, toTreeNode } from '../db';
import { logDebug } from '../logger';

const PUBLIC_STATUSES = ['published', 'soon'] as const;

export function registerTreeRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/tree', async () => {
    const branches = ctx.store.listBranches(PUBLIC_STATUSES);
    const publishedBranchIds = new Set(
      branches.filter((branch) => branch.status === 'published').map((branch) => branch.id),
    );
    const branchStatus = new Map(branches.map((branch) => [branch.id, branch.status]));
    // Узел публичен только если и он, и его ветвь опубликованы.
    const nodes = ctx.store
      .listNodes({ statuses: PUBLIC_STATUSES })
      .filter((node) => publishedBranchIds.has(node.branchId))
      .map((node) => toTreeNode(node, branchStatus.get(node.branchId) ?? 'published'));

    // Секретные бейджи не раскрываются в публичном дереве.
    const achievements = ctx.store.listAchievements().filter((item) => item.hidden === 0);
    logDebug('tree', 'public tree served', {
      branches: branches.length,
      nodes: nodes.length,
      achievements: achievements.length,
    });
    // Q3: порог квиза — публичная настройка, клиент не хардкодит 80.
    return { branches, nodes, achievements, version: 1, quizPassThreshold: ctx.config.quizPassThreshold };
  });

  app.get('/api/tree/full', { preHandler: adminGuard(ctx.config) }, async () => {
    const branches = ctx.store.listBranches();
    const branchStatus = new Map(branches.map((branch) => [branch.id, branch.status]));
    const nodes = ctx.store
      .listNodes()
      .map((node) => toNodeDetail(node, branchStatus.get(node.branchId) ?? 'published'));
    const achievements = ctx.store.listAchievements();

    logDebug('tree', 'full tree served', {
      branches: branches.length,
      nodes: nodes.length,
      achievements: achievements.length,
    });
    return { branches, nodes, achievements, version: 1, quizPassThreshold: ctx.config.quizPassThreshold };
  });
}
