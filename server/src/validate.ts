/**
 * Валидатор графа Skill Tree.
 *
 * Проверяет: дубликаты id, битые branchId/requires/achievementId, циклы,
 * недостижимые узлы, пересечения позиций, ветки без узлов, узлы без контента,
 * некорректные tier/xp и вопросы квиза. Ошибки блокируют импорт, предупреждения
 * только показываются администратору.
 */

import { QUIZ_EXPLANATION_MAX, type Achievement, type Quiz } from '@skill-tree/shared';
import {
  toNodeDetail,
  toTreeNode,
  type BranchRow,
  type NodeRow,
} from './db';

export type IssueSeverity = 'error' | 'warning';

/** Одна найденная проблема. */
export interface ValidationIssue {
  code: string;
  severity: IssueSeverity;
  entity: string;
  message: string;
}

/** Итог валидации. */
export interface ValidationReport {
  ok: boolean;
  counts: {
    branches: number;
    nodes: number;
    published: number;
    soon: number;
    draft: number;
    errors: number;
    warnings: number;
  };
  issues: ValidationIssue[];
}

function groupDuplicates(ids: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return new Map([...counts].filter(([, count]) => count > 1));
}

function checkQuiz(nodeId: string, quiz: Quiz[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const question of quiz) {
    const label = `${nodeId}/${question.id}`;
    if (question.type === 'single') {
      const options = question.options ?? [];
      if (options.length < 2 || typeof question.answer !== 'number' || question.answer < 0 || question.answer >= options.length) {
        issues.push({
          code: 'quiz_invalid',
          severity: 'warning',
          entity: label,
          message: 'single: нужно ≥2 вариантов и answer — индекс существующего варианта',
        });
      }
    } else if (question.type === 'multi') {
      const options = question.options ?? [];
      const answers = Array.isArray(question.answer) ? question.answer : [];
      if (options.length < 2 || answers.length === 0 || answers.some((index) => index < 0 || index >= options.length)) {
        issues.push({
          code: 'quiz_invalid',
          severity: 'warning',
          entity: label,
          message: 'multi: нужно ≥2 вариантов и непустой answer из существующих индексов',
        });
      }
    } else {
      const items = question.items ?? [];
      const answers = Array.isArray(question.answer) ? question.answer : [];
      if (items.length === 0 || answers.length === 0 || answers.some((index) => index < 0 || index >= items.length)) {
        issues.push({
          code: 'quiz_invalid',
          severity: 'warning',
          entity: label,
          message: 'checklist: нужны items и answer — индексы верных утверждений',
        });
      }
    }
    if (
      typeof question.explanation === 'string' &&
      question.explanation.length > QUIZ_EXPLANATION_MAX
    ) {
      issues.push({
        code: 'quiz_explanation_too_long',
        severity: 'warning',
        entity: label,
        message: `объяснение длиннее ${QUIZ_EXPLANATION_MAX} символов`,
      });
    }
  }
  return issues;
}

/** Полная проверка графа. */
export function validateGraph(
  branches: BranchRow[],
  nodes: NodeRow[],
  achievements: Achievement[],
): ValidationReport {
  const issues: ValidationIssue[] = [];
  const branchIds = new Set(branches.map((branch) => branch.id));
  const branchStatus = new Map(branches.map((branch) => [branch.id, branch.status]));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const achievementIds = new Set(achievements.map((item) => item.id));

  for (const [id, count] of groupDuplicates(branches.map((branch) => branch.id))) {
    issues.push({ code: 'duplicate_id', severity: 'error', entity: `branch:${id}`, message: `id ветки встречается ${count} раза` });
  }
  for (const [id, count] of groupDuplicates(nodes.map((node) => node.id))) {
    issues.push({ code: 'duplicate_id', severity: 'error', entity: `node:${id}`, message: `id узла встречается ${count} раза` });
  }
  for (const [id, count] of groupDuplicates(achievements.map((item) => item.id))) {
    issues.push({ code: 'duplicate_id', severity: 'error', entity: `achievement:${id}`, message: `id достижения встречается ${count} раза` });
  }

  const requiresByNode = new Map<string, string[]>();
  for (const node of nodes) {
    requiresByNode.set(node.id, toTreeNode(node).requires);
  }

  for (const node of nodes) {
    if (!branchIds.has(node.branchId)) {
      issues.push({
        code: 'broken_branch',
        severity: 'error',
        entity: node.id,
        message: `ветка «${node.branchId}» не существует`,
      });
    }
    if (node.status === 'published' && branchStatus.get(node.branchId) !== 'published') {
      issues.push({
        code: 'published_under_nonpublished_branch',
        severity: 'warning',
        entity: node.id,
        message: `узел опубликован, но ветвь «${node.branchId}» имеет статус «${branchStatus.get(node.branchId) ?? 'missing'}»`,
      });
    }
    if (node.tier < 1) {
      issues.push({ code: 'invalid_tier', severity: 'error', entity: node.id, message: `tier=${node.tier}, должен быть ≥ 1` });
    }
    if (node.xp <= 0) {
      issues.push({ code: 'invalid_xp', severity: 'error', entity: node.id, message: `xp=${node.xp}, должен быть > 0` });
    }
    if (node.achievementId !== null && !achievementIds.has(node.achievementId)) {
      issues.push({
        code: 'broken_achievement',
        severity: 'warning',
        entity: node.id,
        message: `достижение «${node.achievementId}» не существует`,
      });
    }
    for (const requiredId of requiresByNode.get(node.id) ?? []) {
      if (requiredId === node.id) {
        issues.push({ code: 'self_require', severity: 'error', entity: node.id, message: 'узел требует сам себя' });
      } else if (!nodeIds.has(requiredId)) {
        issues.push({
          code: 'broken_requires',
          severity: 'error',
          entity: node.id,
          message: `requires ссылается на несуществующий узел «${requiredId}»`,
        });
      }
    }
    if (node.status === 'published' && node.contentMd.trim() === '') {
      issues.push({
        code: 'missing_content',
        severity: 'warning',
        entity: node.id,
        message: 'узел опубликован, но contentMd пуст',
      });
    }
    if (node.status === 'published') {
      const quiz = toNodeDetail(node).quiz;
      if (quiz.length === 0) {
        issues.push({
          code: 'missing_quiz',
          severity: 'warning',
          entity: node.id,
          message: 'узел опубликован, но вопросов квиза нет',
        });
      } else {
        issues.push(...checkQuiz(node.id, quiz));
      }
    }
  }

  // Циклы в графе requires.
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycleNodes = new Set<string>();
  const visit = (id: string): void => {
    const current = state.get(id) ?? 0;
    if (current === 2) {
      return;
    }
    if (current === 1) {
      const start = stack.indexOf(id);
      if (start >= 0) {
        for (const cycleId of stack.slice(start)) {
          cycleNodes.add(cycleId);
        }
      }
      return;
    }
    state.set(id, 1);
    stack.push(id);
    for (const requiredId of requiresByNode.get(id) ?? []) {
      if (nodeIds.has(requiredId)) {
        visit(requiredId);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const node of nodes) {
    visit(node.id);
  }
  for (const id of cycleNodes) {
    issues.push({ code: 'cycle', severity: 'error', entity: id, message: 'узел участвует в цикле requires' });
  }

  // Недостижимые узлы: нет пути от корней (узлов без requires).
  const reachable = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (reachable.has(node.id)) {
        continue;
      }
      const required = requiresByNode.get(node.id) ?? [];
      if (required.every((id) => reachable.has(id))) {
        reachable.add(node.id);
        changed = true;
      }
    }
  }
  for (const node of nodes) {
    if (!reachable.has(node.id) && !cycleNodes.has(node.id)) {
      issues.push({
        code: 'unreachable',
        severity: 'warning',
        entity: node.id,
        message: 'узел недостижим: цепочка requires не ведёт к корню',
      });
    }
  }

  // Пересечения позиций.
  const nodePositions = new Map<string, string[]>();
  for (const node of nodes) {
    const key = `${node.positionX},${node.positionY}`;
    nodePositions.set(key, [...(nodePositions.get(key) ?? []), node.id]);
  }
  for (const [key, ids] of nodePositions) {
    if (ids.length > 1) {
      issues.push({
        code: 'position_collision',
        severity: 'error',
        entity: `position:${key}`,
        message: `позицию делят узлы: ${ids.slice(0, 6).join(', ')}${ids.length > 6 ? '…' : ''}`,
      });
    }
  }
  const branchPositions = new Map<string, string[]>();
  for (const branch of branches) {
    const key = `${branch.positionX},${branch.positionY}`;
    branchPositions.set(key, [...(branchPositions.get(key) ?? []), branch.id]);
  }
  for (const [key, ids] of branchPositions) {
    if (ids.length > 1) {
      issues.push({
        code: 'position_collision',
        severity: 'error',
        entity: `position:${key}`,
        message: `позицию делят ветки: ${ids.join(', ')}`,
      });
    }
  }

  // Ветки без узлов.
  const nodesByBranch = new Map<string, number>();
  for (const node of nodes) {
    nodesByBranch.set(node.branchId, (nodesByBranch.get(node.branchId) ?? 0) + 1);
  }
  for (const branch of branches) {
    if ((nodesByBranch.get(branch.id) ?? 0) === 0) {
      issues.push({
        code: 'empty_branch',
        severity: 'warning',
        entity: branch.id,
        message: 'в ветке нет ни одного узла',
      });
    }
  }

  // conditionJson достижений должен быть валидным JSON.
  for (const achievement of achievements) {
    try {
      JSON.parse(achievement.conditionJson);
    } catch {
      issues.push({
        code: 'invalid_condition',
        severity: 'warning',
        entity: achievement.id,
        message: 'conditionJson не является валидным JSON',
      });
    }
  }

  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  const published = nodes.filter((node) => node.status === 'published').length;
  const soon = nodes.filter((node) => node.status === 'soon').length;
  const draft = nodes.filter((node) => node.status === 'draft').length;

  return {
    ok: errors === 0,
    counts: {
      branches: branches.length,
      nodes: nodes.length,
      published,
      soon,
      draft,
      errors,
      warnings,
    },
    issues,
  };
}
