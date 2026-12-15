/**
 * Общий контракт Skill Tree.
 *
 * Пакет используют и сервер, и веб-клиент. Здесь только типы, константы и
 * чистые функции без побочных эффектов — никаких обращений к DOM, БД и сети.
 *
 * Соглашения:
 * - даты в данных — ISO-строки (машинный формат), человеку их показывает UI
 *   в формате ДД.ММ.ГГГГ;
 * - `requires` — список id узлов, которые нужно завершить до открытия узла;
 * - `locked` — вычисляемое поле выдачи: `true` для узлов со статусом `soon`
 *   и для узлов ветки со статусом `soon`.
 */

/** Статусы ветки и узла: черновик, опубликовано, скоро. */
export type BranchStatus = 'draft' | 'published' | 'soon';

/** Статусы ветки (для валидации и фильтров на клиенте и сервере). */
export const BRANCH_STATUSES: readonly BranchStatus[] = ['draft', 'published', 'soon'];

/** Статусы узла (совпадают со статусами ветки). */
export const NODE_STATUSES: readonly BranchStatus[] = ['draft', 'published', 'soon'];

/** Порог успешной сдачи квиза, проценты. */
export const QUIZ_PASS_THRESHOLD = 80;

/**
 * Лимиты квиза — единый источник для серверной zod-схемы и клиентского
 * редактора. Меняются здесь, чтобы UI и API не разъезжались.
 */
export const QUIZ_MAX_QUESTIONS = 20;
/** Максимум вариантов ответа у вопроса типа single/multi. */
export const QUIZ_MAX_OPTIONS = 12;
/** Максимум пунктов у вопроса типа checklist. */
export const QUIZ_MAX_ITEMS = 12;
/** Максимальная длина текста вопроса, символов. */
export const QUIZ_Q_MAX = 1000;
/** Максимальная длина одного варианта/пункта, символов. */
export const QUIZ_OPTION_MAX = 500;
/** Максимальная длина подсказки к вопросу, символов. */
export const QUIZ_HINT_MAX = 1000;
/**
 * Максимальная длина объяснения ответа, символов.
 * Отдельный лимит (не QUIZ_Q_MAX): объяснение — это развёрнутый markdown
 * с кодом/формулами и может быть длиннее текста самого вопроса.
 */
export const QUIZ_EXPLANATION_MAX = 2000;
/** Минимум вариантов ответа для single/multi. */
export const QUIZ_MIN_OPTIONS = 2;
/** Минимум пунктов для checklist. */
export const QUIZ_MIN_ITEMS = 1;

/** Ветка дерева навыков. */
export type Branch = {
  id: string;
  title: string;
  icon: string;
  color: string;
  description: string | null;
  positionX: number;
  positionY: number;
  requiredLevel: number;
  status: BranchStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

/** Узел дерева без тяжёлого содержимого (для карты). */
export type TreeNode = {
  id: string;
  branchId: string;
  title: string;
  summary: string | null;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  positionX: number;
  positionY: number;
  status: BranchStatus;
  achievementId: string | null;
  /** Позиция узла внутри ветви; задаётся админским reorder. */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  locked?: boolean;
};

/**
 * Вопрос квиза.
 *
 * - `single` — один правильный вариант, `answer` — индекс в `options`;
 * - `multi` — несколько правильных, `answer` — массив индексов в `options`;
 * - `checklist` — утверждения в `items`, `answer` — массив индексов верных.
 */
export type Quiz = {
  id: string;
  type: 'single' | 'multi' | 'checklist';
  q: string;
  options?: string[];
  answer?: number | number[];
  items?: string[];
  hint?: string;
  /** Развёрнутое объяснение после проверки ответа (markdown, по кнопке). */
  explanation?: string;
};

/** Полное содержимое узла (отдаётся только на странице узла). */
export type NodeDetail = TreeNode & {
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  quiz: Quiz[];
  /**
   * Версия записи для оптимистичной блокировки: сервер инкрементирует её при
   * каждом успешном изменении, клиент присылает ожидаемую в PATCH.
   */
  version: number;
};

/** Поля узла, которые можно изменить частично (PATCH); `id` меняется reorder'ом. */
type NodePatchFields = {
  branchId: string;
  title: string;
  summary: string | null;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  positionX: number;
  positionY: number;
  status: BranchStatus;
  sortOrder: number;
  achievementId: string | null;
  quiz: Quiz[];
};

/**
 * Частичное изменение узла: все поля необязательны, но хотя бы одно должно
 * быть задано. `id` и `version` сюда не входят — id задан в пути, ожидаемая
 * версия передаётся отдельным аргументом PATCH.
 */
export type NodePatchInput = Partial<NodePatchFields> &
  {
    [K in keyof NodePatchFields]: { [P in K]-?: NodePatchFields[P] };
  }[keyof NodePatchFields];

/** Достижение. `conditionJson` — JSON-строка с условием выдачи. */
export type Achievement = {
  id: string;
  title: string;
  description: string | null;
  icon: string | null;
  conditionJson: string;
  hidden: number;
};

/**
 * Прогресс пользователя.
 *
 * Сервер хранит и мержит прогресс, но НЕ пересчитывает XP: формула живёт на
 * клиенте (`xpForLevel` / `computeLevel`), сервер лишь сохраняет снимок.
 */
export type ProgressPayload = {
  completedNodes: string[];
  practiceChecklists: Record<string, boolean[]>;
  notes: Record<string, string>;
  spentSkillPoints: string[];
  quizPassed: Record<string, number>;
  seenAchievements: string[];
  lastVisit: string;
  formulaVersion: number;
  /** Монотонный номер локальной правки: защищает замену заметок/чек-листов от stale replay. */
  revision: number;
  /** Метка серверного сброса прогресса: старый клиент со старым снимком не воскрешает данные. */
  resetAt: string | null;
};

/**
 * Сколько XP нужно, чтобы перейти с уровня `n - 1` на уровень `n`.
 *
 * Формула зафиксирована контрактом: `Math.round(100 * n^1.5)`.
 * Уровень 1 стоит 100 XP, уровень 2 — 283 XP и так далее.
 */
export function xpForLevel(n: number): number {
  return Math.round(100 * Math.pow(n, 1.5));
}

/**
 * Суммарный XP, необходимый для достижения уровня `level`.
 * Уровень 1 — 0 XP, уровень 2 — 100 XP, уровень 3 — 383 XP.
 */
export function totalXpForLevel(level: number): number {
  let total = 0;
  for (let n = 1; n < level; n += 1) {
    total += xpForLevel(n);
  }
  return total;
}

/**
 * Уровень по накопленному XP. Уровень 1 — от 0 XP.
 * Некорректное значение (NaN, отрицательное) трактуется как 0 XP.
 */
export function computeLevel(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) {
    return 1;
  }
  let level = 1;
  let remaining = Math.floor(xp);
  while (remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level += 1;
    if (level > 10_000) {
      break;
    }
  }
  return level;
}

/**
 * Доступен ли узел: опубликован, уровень достаточен и все `requires`
 * завершены. Черновики и `soon` недоступны всегда.
 */
export function isNodeAvailable(node: TreeNode, completed: string[], level: number): boolean {
  if (node.status !== 'published') {
    return false;
  }
  if (!Number.isFinite(level) || level < node.requiredLevel) {
    return false;
  }
  const done = new Set(completed);
  return node.requires.every((id) => done.has(id));
}

/** Пустой прогресс нового пользователя. */
export function emptyProgress(): ProgressPayload {
  return {
    completedNodes: [],
    practiceChecklists: {},
    notes: {},
    spentSkillPoints: [],
    quizPassed: {},
    seenAchievements: [],
    lastVisit: new Date().toISOString(),
    formulaVersion: 1,
    revision: 0,
    resetAt: null,
  };
}

// Контракты авторизации (ADR-001) и чистые функции прогресса для сервера.
// Реэкспорт из index сохраняет единственную точку входа пакета.
export * from './auth';
export * from './progression';
