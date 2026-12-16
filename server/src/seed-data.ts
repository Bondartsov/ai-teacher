/**
 * @deprecated Устаревшие данные сида (до синхронизации с живой БД 15.12.2026).
 * Актуальный источник для seedIfEmpty — seed-snapshot.ts; этот файл оставлен
 * только для обратной совместимости импортов типов/старых ссылок.
 *
 * Контент 40 «богатых» узлов лежит отдельно в seed-content.ts, чтобы файл
 * данных не разрастался. Все даты в комментариях — ДД.ММ.ГГГГ.
 */

/** Ссылка в блоке ресурсов узла. */
export interface ResourceLink {
  title: string;
  url?: string;
  note?: string;
}

/** Таблица внутри контента (GFM). */
export interface RichTable {
  title: string;
  headers: string[];
  rows: string[][];
}

/** Пример кода внутри контента (GFM, fence ~~~). */
export interface RichCode {
  title: string;
  lang: string;
  lines: string[];
}

/** Вопрос сида: id генерируется как `<nodeId>-q<N>`. */
export type SeedQuiz =
  | { type: 'single'; q: string; options: string[]; answer: number; hint?: string }
  | { type: 'multi'; q: string; options: string[]; answer: number[]; hint?: string }
  | { type: 'checklist'; q: string; items: string[]; answer: number[]; hint?: string };

/** Содержимое «богатого» узла. */
export interface RichSpec {
  lead: string;
  points: string[];
  table?: RichTable;
  code?: RichCode;
  takeaways: string[];
  practice: string[];
  resources: ResourceLink[];
  quiz: SeedQuiz[];
}

/** Ветка сида: позиция — центр кластера узлов. */
export interface BranchSeed {
  id: string;
  title: string;
  icon: string;
  color: string;
  description: string;
  positionX: number;
  positionY: number;
  requiredLevel: number;
  sortOrder: number;
}

/** Достижение сида. */
export interface AchievementSeed {
  id: string;
  title: string;
  description: string;
  icon: string;
  conditionJson: string;
  hidden: number;
}

/** 12 веток вокруг центральной `fundamentals`. */
export const BRANCHES: BranchSeed[] = [
  {
    id: 'fundamentals',
    title: 'Основы LLM',
    icon: '🧠',
    color: '#4f8cff',
    description: 'База: как устроены LLM, токены, контекст и когда ИИ вообще не нужен.',
    positionX: 0,
    positionY: 0,
    requiredLevel: 1,
    sortOrder: 0,
  },
  {
    id: 'terminology',
    title: 'Терминология',
    icon: '📖',
    color: '#7c6cff',
    description: 'Словарь индустрии: аббревиатуры, сленг и точные значения терминов.',
    positionX: -380,
    positionY: 0,
    requiredLevel: 1,
    sortOrder: 1,
  },
  {
    id: 'philosophy',
    title: 'Философия ИИ',
    icon: '🏛',
    color: '#b07cff',
    description: 'Вопросы о мышлении, понимании и границах интеллекта машин.',
    positionX: 380,
    positionY: 0,
    requiredLevel: 1,
    sortOrder: 2,
  },
  {
    id: 'prompting',
    title: 'Промптинг',
    icon: '✍️',
    color: '#22b8a6',
    description: 'Как формулировать задачи, чтобы модель выдавала предсказуемый результат.',
    positionX: -640,
    positionY: -460,
    requiredLevel: 2,
    sortOrder: 3,
  },
  {
    id: 'coding',
    title: 'ИИ в кодинге',
    icon: '💻',
    color: '#3aa0ff',
    description: 'ИИ в разработке: редакторы, агенты, правила и ревью кода.',
    positionX: -640,
    positionY: 460,
    requiredLevel: 3,
    sortOrder: 4,
  },
  {
    id: 'agents',
    title: 'Агенты',
    icon: '🤖',
    color: '#ff8a3d',
    description: 'Автономные системы: инструменты, циклы, память и оценка.',
    positionX: 0,
    positionY: -560,
    requiredLevel: 3,
    sortOrder: 5,
  },
  {
    id: 'harness',
    title: 'Харнесс и MCP',
    icon: '🛠',
    color: '#f2b134',
    description: 'Инженерная обвязка вокруг модели: tools, MCP, sandbox.',
    positionX: 0,
    positionY: 560,
    requiredLevel: 3,
    sortOrder: 6,
  },
  {
    id: 'models',
    title: 'Модели',
    icon: '🧩',
    color: '#6ecf6e',
    description: 'Ландшафт моделей, архитектуры, квантизация и выбор под задачу.',
    positionX: 640,
    positionY: -460,
    requiredLevel: 3,
    sortOrder: 7,
  },
  {
    id: 'rag',
    title: 'RAG и чат-боты',
    icon: '📚',
    color: '#38bdf8',
    description: 'Поиск по знаниям, чат-боты и groundedness.',
    positionX: 640,
    positionY: 460,
    requiredLevel: 3,
    sortOrder: 8,
  },
  {
    id: 'history',
    title: 'История ИИ',
    icon: '🕰',
    color: '#c08457',
    description: 'От Тьюринга до агентов: как мы сюда пришли.',
    positionX: -980,
    positionY: -120,
    requiredLevel: 2,
    sortOrder: 9,
  },
  {
    id: 'safety',
    title: 'Безопасность',
    icon: '🛡',
    color: '#ef5b6b',
    description: 'Угрозы, атаки, guardrails и регулирование.',
    positionX: 980,
    positionY: -120,
    requiredLevel: 3,
    sortOrder: 10,
  },
  {
    id: 'product',
    title: 'Продукт',
    icon: '📈',
    color: '#f472b6',
    description: 'Когда ИИ приносит пользу, а когда это дорогая игрушка.',
    positionX: 0,
    positionY: 980,
    requiredLevel: 3,
    sortOrder: 11,
  },
];

/** Заголовки узлов по веткам, строго по порядку. */
export const NODE_TITLES: Record<string, string[]> = {
  fundamentals: [
    'Что такое LLM и почему это работает',
    'Токены и токенизация',
    'Контекстное окно',
    'Embeddings',
    'Sampling: temperature, top-p, top-k',
    'Галлюцинации: механизм и что делать',
    'Pre-training vs fine-tuning vs RLHF/DPO',
    'Local vs API inference',
    'Latency, стоимость, throughput',
    'Structured output и JSON-режимы',
    'Когда НЕ надо использовать ИИ',
  ],
  terminology: [
    'Аббревиатуры (LLM, RAG, MCP, MoE, CoT, RLHF…)',
    'Сленг сообщества',
    'System / user / assistant messages',
    'Prompt vs context vs instruction',
    'Grounding, hallucination',
    'Jailbreak и prompt injection',
    'Fine-tune vs LoRA vs distillation',
    'Agent, tool, function call',
    'Embeddings, vector DB, semantic search',
    'Chunking и reranking',
    'Отличия «ML-инженер» vs «LLM-инженер» vs «vibe coder»',
    'Глоссарий-разговорник (шпаргалка)',
  ],
  philosophy: [
    'Что такое «интеллект»',
    'Тест Тьюринга и его критика',
    'Китайская комната (Сёрл)',
    'Синтаксис vs семантика',
    'Functionalism и другие теории сознания',
    'Что значит «понимать» для модели',
    'Anthropomorphism: почему мы очеловечиваем',
    'Alignment: философская постановка',
    'Paperclip maximizer, instrumental convergence',
    'Экзистенциальные vs обычные риски',
    'Этика данных и обучения',
    'AGI: определения и споры',
  ],
  prompting: [
    'Анатомия хорошего промпта',
    'Zero-shot / few-shot',
    'Chain-of-thought и его критика',
    'ReAct',
    'Structured output',
    'Роли и system prompt',
    'Подбор few-shot примеров',
    'Meta-prompting',
    'Prompt injection: атаки и защиты',
    'Оценка качества промптов',
    'Итерации и отладка',
    'Декомпозиция задач',
  ],
  coding: [
    'Что такое vibe coding',
    'Cursor / Windsurf / Zed / Continue',
    'Claude Code / Aider / Cline',
    'Agentic editing: как это работает',
    'Правила: .cursorrules, CLAUDE.md, AGENTS.md',
    'Как ставить задачи агенту',
    'Code review с ИИ',
    'Тесты: ИИ пишет, ты ревьюишь',
    'Рефакторинг с ИИ',
    'Работа с legacy-кодом',
    'Документация и коммиты',
    'Ограничения: чему не доверять',
  ],
  agents: [
    'Агент vs workflow',
    'Tools & function calling',
    'ReAct loop',
    'Планирование и декомпозиция',
    'Память: короткая и длинная',
    'Multi-agent системы',
    'Паттерны: orchestrator-worker, reflection, debate',
    'Оценка агентов (evals)',
    'Отладка и observability (traces)',
    'Human-in-the-loop',
    'Стоимость и лимиты',
    'Безопасность: sandbox, approvals',
  ],
  harness: [
    'Что такое harness',
    'System prompt и правила харнесса',
    'Tools: анатомия',
    'MCP: зачем и что это',
    'MCP: tools / resources / prompts',
    'MCP: транспорты (stdio, SSE, HTTP)',
    'Свой MCP-сервер',
    'Клиенты MCP',
    'Плагины и расширения',
    'Sandbox и approvals',
    'Логирование и отладка MCP',
    'Capstone: сеть из 3+ MCP-серверов',
  ],
  models: [
    'Ландшафт провайдеров',
    'Открытые vs закрытые',
    'Архитектуры: transformer, MoE',
    'Размеры моделей и что они значат',
    'Reasoning-модели (o-серия, R1, thinking)',
    'Квантизация (GGUF, AWQ)',
    'Локальный запуск (Ollama, llama.cpp, vLLM)',
    'Длинные контекстные окна',
    'Мультимодальность',
    'Бенчмарки: что значат и чего не значат',
    'Выбор модели под задачу',
    'Цены, лимиты, батчи',
  ],
  rag: [
    'Анатомия чат-бота',
    'RAG: зачем и когда',
    'Пайплайн RAG',
    'Chunking стратегии',
    'Embedding-модели',
    'Vector DB',
    'Hybrid search и reranking',
    'Citations и groundedness',
    'Память и персонализация',
    'Каналы: TG, Discord, веб',
    'Оценка RAG',
    'Fine-tune vs RAG vs prompt',
  ],
  history: [
    'Тьюринг и ранние идеи',
    'Перцептрон, AI winter',
    'Expert systems',
    'Возрождение: backprop, SVM',
    'Deep learning revolution (2012+)',
    'Трансформеры (2017)',
    'GPT-1/2/3',
    'ChatGPT-момент',
    'Эпоха открытых моделей',
    'Агенты и MCP (2024+)',
  ],
  safety: [
    'Модель угроз',
    'Prompt injection',
    'Jailbreak',
    'Data exfiltration',
    'Dual-use: модель как оружие',
    'Alignment технически',
    'RLHF и его ограничения',
    'Red teaming',
    'Guardrails',
    'Приватность и PII',
    'Регулирование (EU AI Act и др.)',
    'Responsible disclosure',
  ],
  product: [
    'Когда ИИ нужен, а когда нет',
    'Оценка ROI',
    'Приоритизация use-cases',
    'Discovery с ИИ',
    'Стоимость vs качество',
    'Evals как продуктовая метрика',
    'MVP и итерации',
    'UX для ИИ: uncertainty, trust',
    'Коммуникация с командами',
    'Юридика и лицензии',
    'Метрики успеха',
    'Anti-patterns',
  ],
};

/** 8 достижений: ветки, пороги узлов и одно секретное. */
export const ACHIEVEMENTS: AchievementSeed[] = [
  {
    id: 'first-step',
    title: 'Первый шаг',
    description: 'Завершён первый узел.',
    icon: '🌱',
    conditionJson: '{"kind":"nodes","count":1}',
    hidden: 0,
  },
  {
    id: 'ten-nodes',
    title: 'Десятка',
    description: 'Завершено 10 узлов.',
    icon: '🔟',
    conditionJson: '{"kind":"nodes","count":10}',
    hidden: 0,
  },
  {
    id: 'forty-nodes',
    title: 'Сорок узлов',
    description: 'Завершено 40 узлов — половина пути до уверенного уровня.',
    icon: '🏅',
    conditionJson: '{"kind":"nodes","count":40}',
    hidden: 0,
  },
  {
    id: 'branch-fundamentals',
    title: 'База освоена',
    description: 'Пройдена вся ветка «Основы LLM».',
    icon: '🧠',
    conditionJson: '{"kind":"branch","branchId":"fundamentals"}',
    hidden: 0,
  },
  {
    id: 'branch-harness',
    title: 'Инженер харнессов',
    description: 'Пройдена вся ветка «Харнесс и MCP».',
    icon: '🛠',
    conditionJson: '{"kind":"branch","branchId":"harness"}',
    hidden: 0,
  },
  {
    id: 'branch-agents',
    title: 'Архитектор агентов',
    description: 'Пройдена вся ветка «Агенты».',
    icon: '🤖',
    conditionJson: '{"kind":"branch","branchId":"agents"}',
    hidden: 0,
  },
  {
    id: 'branch-safety',
    title: 'Безопасник',
    description: 'Пройдена вся ветка «Безопасность».',
    icon: '🛡',
    conditionJson: '{"kind":"branch","branchId":"safety"}',
    hidden: 0,
  },
  {
    id: 'secret-completionist',
    title: 'Коллекционер',
    description: 'Секретное достижение: завершено 100 узлов.',
    icon: '💎',
    conditionJson: '{"kind":"nodes","count":100,"hidden":true}',
    hidden: 1,
  },
];
