/**
 * Снимок проверенного контента живой БД (16.12.2026; дополнен по книге
 * «Агенты и вайб-кодинг»). Данные — в seed-snapshot.json (12 ветвей,
 * 170 узлов, все published, 8 достижений), чтобы tsx не компилировал большой
 * TS-массив при каждом старте.
 * Не редактировать вручную; проверяется тестами seed-cli и сценарной приёмкой.
 */

import { readFileSync } from 'node:fs';
import type { Quiz } from '@skill-tree/shared';

export interface SeedBranchSnapshot {
  id: string;
  title: string;
  icon: string;
  color: string;
  description: string | null;
  positionX: number;
  positionY: number;
  requiredLevel: number;
  status: 'draft' | 'published' | 'soon';
  sortOrder: number;
}

export interface SeedAchievementSnapshot {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  conditionJson: string;
  hidden: number;
}

export interface SeedNodeSnapshot {
  id: string;
  branchId: string;
  title: string;
  summary: string;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  positionX: number;
  positionY: number;
  status: 'draft' | 'published' | 'soon';
  achievementId: string | null;
  sortOrder: number;
  quiz: Quiz[];
}

interface SeedSnapshotFile {
  branches: SeedBranchSnapshot[];
  achievements: SeedAchievementSnapshot[];
  nodes: SeedNodeSnapshot[];
}

const snapshot = JSON.parse(
  readFileSync(new URL('./seed-snapshot.json', import.meta.url), 'utf8'),
) as SeedSnapshotFile;

export const SEED_BRANCH_SNAPSHOT: SeedBranchSnapshot[] = snapshot.branches;
export const SEED_ACHIEVEMENT_SNAPSHOT: SeedAchievementSnapshot[] = snapshot.achievements;
export const SEED_NODE_SNAPSHOT: SeedNodeSnapshot[] = snapshot.nodes;
