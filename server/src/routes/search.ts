/**
 * Поиск по узлам: заголовок, описание и ВСЕ текстовые поля, включая весь
 * сериализованный `quiz_json` (решение Q6). Ложные срабатывания на служебные
 * ключи JSON (`type`, `answer` и т.п.) приняты владельцем.
 *
 * Ищутся только published-узлы опубликованных ветвей (черновики и закрытые
 * soon-узлы не утекают). Результат — сниппет без markdown-разметки.
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import type { NodeRow } from '../db';
import { logDebug } from '../logger';

const QuerySchema = z.object({
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

interface SearchResult {
  id: string;
  title: string;
  branchId: string;
  status: string;
  snippet: string;
}

function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Эквивалент SQL LIKE '%query%' по всем текстовым колонкам и всему JSON.
 * Сравнение в JS: встроенный SQLite LIKE регистронезависим только для ASCII,
 * а поиск должен работать и по кириллице.
 */
export function matchesNodeQuery(row: NodeRow, needle: string): boolean {
  return (
    row.title.toLowerCase().includes(needle) ||
    (row.summary ?? '').toLowerCase().includes(needle) ||
    row.contentMd.toLowerCase().includes(needle) ||
    row.practiceMd.toLowerCase().includes(needle) ||
    row.resourcesMd.toLowerCase().includes(needle) ||
    row.quizJson.toLowerCase().includes(needle)
  );
}

function makeSnippet(text: string, query: string): string {
  const lower = text.toLowerCase();
  const index = lower.indexOf(query.toLowerCase());
  if (index < 0) {
    return text.length > 160 ? `${text.slice(0, 157)}…` : text;
  }
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, index + query.length + 90);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function registerSearchRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get(
    '/api/search',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request) => {
      const { q, limit } = QuerySchema.parse(request.query ?? {});
      const query = (q ?? '').trim();
      if (query.length < 2) {
        return { query, results: [] as SearchResult[] };
      }

      const needle = query.toLowerCase();
      // Публичный поиск не видит узлы черновых/скоро-ветвей.
      const publicBranchIds = new Set(
        ctx.store.listBranches(['published']).map((branch) => branch.id),
      );
      // soon-узлы закрыты для читателя (/api/node отдаёт 404): их текст не
      // должен утекать через полнотекстовый поиск и сниппеты.
      const rows = ctx.store
        .listNodes({ statuses: ['published'] })
        .filter((row) => publicBranchIds.has(row.branchId));
      const scored: Array<{ score: number; result: SearchResult }> = [];

      for (const row of rows) {
        if (!matchesNodeQuery(row, needle)) continue;

        const titleMatch = row.title.toLowerCase().includes(needle);
        const summaryMatch = (row.summary ?? '').toLowerCase().includes(needle);
        const plain = stripMarkdown(
          [row.contentMd, row.practiceMd, row.resourcesMd].filter(Boolean).join('\n'),
        );
        const quizPlain = stripMarkdown(row.quizJson);
        const contentMatch = plain.toLowerCase().includes(needle);
        const quizMatch = quizPlain.toLowerCase().includes(needle);
        const score = titleMatch ? 0 : summaryMatch ? 1 : 2;
        const source = contentMatch
          ? plain
          : quizMatch
            ? quizPlain
            : (row.summary ?? row.title);
        scored.push({
          score,
          result: {
            id: row.id,
            title: row.title,
            branchId: row.branchId,
            status: row.status,
            snippet: makeSnippet(source, query),
          },
        });
      }

      scored.sort((left, right) => {
        if (left.score !== right.score) {
          return left.score - right.score;
        }
        return left.result.title.localeCompare(right.result.title, 'ru');
      });

      const results = scored.slice(0, limit ?? 20).map((item) => item.result);
      logDebug('search', 'search served', { requestId: request.id, queryLength: query.length, results: results.length });
      return { query, results };
    },
  );
}
