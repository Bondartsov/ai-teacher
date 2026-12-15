import type {
  Branch,
  NodeDetail,
  NodePatchInput,
  ProgressPayload,
  Quiz,
  TreeNode,
} from '@skill-tree/shared';

export type { Branch, NodeDetail, NodePatchInput, ProgressPayload, Quiz, TreeNode };
export {
  QUIZ_EXPLANATION_MAX,
  QUIZ_HINT_MAX,
  QUIZ_MAX_ITEMS,
  QUIZ_MAX_OPTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_MIN_ITEMS,
  QUIZ_MIN_OPTIONS,
  QUIZ_OPTION_MAX,
  QUIZ_PASS_THRESHOLD,
  QUIZ_Q_MAX,
} from '@skill-tree/shared';

export type BranchStatus = 'draft' | 'published' | 'soon';
export type NodeStatus = 'draft' | 'published' | 'soon';
export type NodeState = 'locked' | 'available' | 'in-progress' | 'completed';
export type MobileView = 'map' | 'list';

/** Бейдж: поля совпадают с контрактом сервера. */
export interface Achievement {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  conditionJson: string;
  hidden: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TreeResponse {
  branches: Branch[];
  nodes: TreeNode[];
  achievements: Achievement[];
  /** Q3: порог сдачи квиза с сервера (1..100), не хардкод клиента. */
  quizPassThreshold: number;
}

export interface SearchHit {
  node: TreeNode;
  branchTitle: string | null;
  snippet: string | null;
}

export interface ValidateIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  path: string | null;
}

export interface ValidateReport {
  ok: boolean;
  issues: ValidateIssue[];
  checkedAt: string | null;
}

export interface AdminProgressRecord {
  id: string;
  user: string;
  progress: ProgressPayload;
  updatedAt: string | null;
}

export interface BranchInput {
  id?: string;
  title: string;
  icon: string;
  color: string;
  description: string;
  positionX: number;
  positionY: number;
  requiredLevel: number;
  status: BranchStatus;
  sortOrder: number;
}

export interface NodeInput {
  id?: string;
  branchId: string;
  title: string;
  summary: string;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  positionX: number;
  positionY: number;
  status: NodeStatus;
  /** Порядок внутри ветви; при отсутствии сервер сохраняет 0. */
  sortOrder?: number;
  achievementId: string | null;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  quiz: Quiz[];
  /** Ожидаемая версия серверной записи; для нового узла отсутствует. */
  version?: number;
}

/** Текстовые поля массовой правки (T5.1); остальные поля не принимаются. */
export interface BatchTextFields {
  title?: string;
  summary?: string | null;
  contentMd?: string;
  practiceMd?: string;
  resourcesMd?: string;
  quiz?: Quiz[];
}

/** Одна строка батча: версия обязательна для оптимистичной блокировки. */
export interface BatchTextInput {
  id: string;
  version: number;
  fields: BatchTextFields;
}

export interface BatchTextResult {
  ok: boolean;
  count: number;
  updated: NodeDetail[];
}

export type NodeRevisionReason = 'create' | 'update' | 'patch' | 'batch' | 'restore' | 'reorder';

/** Одна запись истории правок узла (T6.3): полный снимок после мутации. */
export interface NodeRevision {
  version: number;
  snapshot: NodeDetail;
  changedBy: string;
  changedAt: string;
  reason: NodeRevisionReason | null;
}

export interface AchievementInput {
  id?: string;
  title: string;
  description: string | null;
  icon: string | null;
  conditionJson: string;
  hidden: number;
}

export interface Toast {
  id: string;
  title: string;
  description?: string;
  tone: 'info' | 'success' | 'error';
}

export type SyncState = 'idle' | 'saving' | 'saved' | 'error';

export interface ImportPayload {
  mode: 'merge' | 'replace';
  data: unknown;
}

export interface ImportResult {
  ok: boolean;
  mode: string;
  imported: {
    branches: number;
    nodes: number;
    achievements: number;
  };
}

/** Вход переупорядочивания узлов одной ветви (сервер создаёт конечный контракт). */
export interface ReorderNodesInput {
  branchId: string;
  orderedIds: string[];
  renameIds?: boolean;
  dryRun?: boolean;
}

/** Ответ переупорядочивания: idMap содержит только действительно изменённые ID. */
export interface ReorderResult {
  ok: true;
  changed: boolean;
  idMap: Record<string, string>;
  order: Array<{ oldId: string; newId: string; sortOrder: number }>;
  validation: { ok: boolean; errors: number; warnings: number };
  progressUsers: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
