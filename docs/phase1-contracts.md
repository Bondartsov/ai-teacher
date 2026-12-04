---
id: ПРОЕКТ-phase1-contracts
тип: проект
статус: черновик
версия: 0.1
обновлён: 30.11.2026
владелец: заказчик проекта
область: архитектура
метки: [архитектура, контракты, этап-1, api, sqlite, прогресс, логирование]
---
# Контракты Этапа 1 — «Карта компетенций по ИИ»

Документ фиксирует обязательства Этапа 1: границы этапа, API, схему SQLite, модель прогресса, логирование и риски. Источник истины для developer, devops-qa и reviewer. Любое отклонение от контракта — изменение этого документа с новой версией, а не «так получилось в коде».

Черновик v0.1 от 30.11.2026: ждёт ревью и решений владельца по вопросам 1–4 (раздел 9).

## 1. Назначение и область

### 1.1. Что входит в этап

- Инфраструктура репозитория: npm workspaces `shared`, `server`, `web`; общий `tsconfig.base.json`; скрипты `dev`, `build`, `test`, `lint`.
- Сервер: HTTP API (рекомендация — Fastify, вопрос-1), SQLite через `better-sqlite3`, миграция v1, публичное API, админ-API, прогресс, поиск, health.
- Клиент: карта компетенций (React + React Flow), карточка узла (markdown, практика, ресурсы, квиз, заметки), индикатор уровня/XP/SP, достижения, поиск, админ-экран.
- Данные: пустая база (0 веток, 0 узлов) плюс тестовая фикстура; импорт, экспорт, валидация.
- Локализация: все строки интерфейса — в `web/src/locales/ru.ts`; контент узлов — данные БД, не строки интерфейса.
- Логирование pino: поля, redaction, request id на границах API.
- Запуск: локально (Node 26) и в Docker (`node:22-bookworm-slim`); доступ только с localhost.
- Проверки: unit-тесты формул и merge, integration-тесты API на временной БД, smoke-тест UI.

### 1.2. Что остаётся за пределами этапа

- Контент (этап 2): 141 узел — тексты, практика, ресурсы, квизы, вычитка; конвейер наполнения — вопрос-4.
- Поиск и аналитика (этап 3): FTS5 вместо LIKE, статистика прогресса, расширенные достижения, аудит WCAG AA.
- Выход за localhost (этап 4): аутентификация пользователей, многопользовательский прогресс, публичный хостинг, серверная защита прогресса от подмены.

### 1.3. Инфраструктура и окружение

| Компонент | Решение | Причина |
|---|---|---|
| Монорепозиторий | npm workspaces: `shared`, `server`, `web` | pnpm и corepack в окружении отсутствуют (факт-1) |
| Node локально | 26 | окружение владельца (факт-1) |
| Docker base | `node:22-bookworm-slim` | LTS, glibc, предсобранные бинарники `better-sqlite3`; не alpine (musl) |
| SQLite driver | `better-sqlite3` | синхронный доступ, один процесс, только prepared statements |
| HTTP | Fastify | встроенный pino, JSON-схемы, request id из коробки (рекомендация, вопрос-1) |
| API | `http://127.0.0.1:3001`, порт из `PORT` | localhost-only |
| Web dev | Vite, `http://127.0.0.1:5173`, proxy `/api` | один origin, CORS не нужен |
| Web prod | сервер отдаёт `web/dist` | один origin, один порт |
| Docker publish | `-p 127.0.0.1:3001:3001` | наружу не публикуется |

Структура репозитория (целевая):

```text
ai_teacher/
├── package.json                 # workspaces, скрипты
├── package-lock.json
├── tsconfig.base.json
├── .env.example                 # имена переменных без значений
├── Dockerfile
├── docs/
│   └── phase1-contracts.md      # этот документ
├── shared/
│   ├── package.json
│   └── src/
│       ├── types.ts             # контракты API и прогресса
│       ├── formulas.ts          # xpForLevel, xpToReach, computeLevel
│       ├── progress.ts          # defaultProgress, mergeProgress
│       └── schemas.ts           # zod-схемы для server и web
├── server/
│   ├── package.json
│   └── src/
│       ├── index.ts             # bootstrap, env, listen
│       ├── app.ts               # сборка маршрутов
│       ├── logger.ts            # pino, redaction
│       ├── db/
│       │   ├── connection.ts    # WAL, foreign_keys, busy_timeout
│       │   ├── migrations.ts    # user_version
│       │   ├── migrations/001_init.sql
│       │   └── repositories/{branches,nodes,achievements,progress}.ts
│       ├── routes/{health,tree,node,search,progress,admin}.ts
│       └── middleware/{adminAuth,rateLimit,requestLog}.ts
└── web/
    ├── package.json
    ├── vite.config.ts           # proxy /api → 127.0.0.1:3001
    └── src/
        ├── main.tsx
        ├── locales/ru.ts        # все строки интерфейса
        ├── api/client.ts
        ├── state/progressStore.ts
        ├── pages/{MapPage,NodePage,AdminPage}.tsx
        └── components/…
```

`server/data/app.db` и `*.db-wal` / `*.db-shm` в git не попадают.

## 2. Решения владельца, допущения, факты

### Решение 1. Хостинг — только localhost
<!-- @единица id=решение-1 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «хостинг localhost-only».

Следствия: сервер слушает `127.0.0.1` (в контейнере — `0.0.0.0`, но publish только на loopback); пользовательской аутентификации нет; прогресс один на инсталляцию (строка `progress.id = 1`); публикация наружу — этап 4 и отдельное решение владельца.

### Решение 2. Квизы — у всех 141 узла
<!-- @единица id=решение-2 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «квизы предусмотрены для ВСЕХ 141 узла».

Следствия: `quiz_json` обязателен для `published` и `soon` (проверяет `/api/admin/validate`); `GET /api/node/:id` для видимого узла всегда отдаёт `quiz`; в Этапе 1 контента нет, инвариант проверяется на фикстуре из 141 узла.

### Решение 3. Язык интерфейса — только русский
<!-- @единица id=решение-3 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «язык RU-only (все строки в `locales/ru.ts`)».

Следствия: один файл строк `web/src/locales/ru.ts` с типом `as const`; i18n-библиотеки нет; заголовок `Accept-Language` игнорируется; контент узлов хранится в БД и в `ru.ts` не дублируется.

### Решение 4. Заметки к узлам есть
<!-- @единица id=решение-4 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «заметки к узлам есть».

Следствия: поле `notesEnabled` в контракте узла (по умолчанию `1`); заметки — plain text до 10 000 символов, хранятся в `ProgressPayload.notes` по `nodeId`; отдельной таблицы нет.

### Решение 5. Старт с пустого контента
<!-- @единица id=решение-5 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «готовых markdown-черновиков нет, стартуем пустыми».

Следствия: миграция не сеет данные; пустая база — валидное состояние Этапа 1; демо-фикстура (141 узел) живёт только в тестах и не попадает в рабочую БД автоматически.

### Решение 6. Пакетный менеджер — npm workspaces
<!-- @единица id=решение-6 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «npm workspaces (`shared`, `server`, `web`), а не pnpm (pnpm/corepack в окружении нет)».

Следствия: один `package-lock.json` в корне; запуск по пакетам через `npm run <script> -w <пакет>`; `pnpm-lock.yaml` и `pnpm-workspace.yaml` не создаются.

### Решение 7. Docker-образ на базе node:22-bookworm-slim
<!-- @единица id=решение-7 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «Node 26 локально, Docker-образ на базе `node:22-bookworm-slim` из-за нативного `better-sqlite3`».

Следствия: builder-стадия ставит `python3`, `make`, `g++` и собирает `better-sqlite3`; runtime-стадия без toolchain; локальная версия Node на образ не влияет; alpine не используется.

### Решение 8. Формула очков навыков — допущение
<!-- @единица id=решение-8 вид=решение ответственный=architect метки=допущение -->

Допущение, не решение владельца: `SP = level - 1 - spentSkillPoints.length`. Владелец просил зафиксировать формулу именно как допущение; отдельного подтверждения формулы нет.

Следствия: уровень 1 даёт 0 SP, каждый следующий — 1 SP; потраченное очко не возвращается merge-запросом; при смене формулы клиент опирается на `formulaVersion` (раздел 6.4). Если формула изменится, меняется `CURRENT_FORMULA_VERSION`, а не сохранённый прогресс.

### Факт 1. Окружение разработки
<!-- @единица id=факт-1 вид=факт -->

Локально Node 26; `pnpm` и `corepack` отсутствуют; `better-sqlite3` требует нативной сборки (prebuild или toolchain); Docker доступен. Отсюда npm workspaces и отдельный Docker-образ на Node 22 LTS.

## 3. Статусы узлов и видимость

Статус — одно поле `nodes.status` с тремя значениями:

| Статус | Смысл | Кто видит |
|---|---|---|
| `draft` | узел в работе, контент неполный | только админ |
| `published` | узел опубликован полностью | все |
| `soon` | узел анонсирован, контент закрыт | все видят карточку-заглушку |

Матрица видимости:

| Запрос | `draft` | `published` | `soon` |
|---|---|---|---|
| `GET /api/tree` | не отдаётся | отдаётся, `locked: false` | отдаётся, `locked: true`, без markdown |
| `GET /api/node/:id` без токена | 404 | 200, полностью | 404 |
| `GET /api/node/:id` с `X-Admin-Token` | 200 | 200 | 200 |
| `GET /api/tree/full` | 200 | 200 | 200 |
| `GET /api/search` без токена | не находится | находится | не находится |
| `GET /api/search` с токеном | находится | находится | находится |

Правила:

- `locked` в API — серверный признак «узел анонсирован» (`status === 'soon'`). Блокировка по зависимостям (`requires`, `requiredLevel`) — клиентское вычисление и в API не передаётся, чтобы не смешивать два разных «замка».
- 404 для скрытого узла и для несуществующего узла одинаковы по телу: существование `draft` не раскрывается.
- `GET /api/tree` не отдаёт markdown ни для одного статуса — только метаданные.
- `/api/tree/full` и админские маршруты без валидного `X-Admin-Token` отвечают 401.
- Неверный `X-Admin-Token` на маршруте, где токен меняет поведение (`/api/node/:id`, `/api/search`), — 401, а не «тихо публичный ответ».

## 4. Схема данных SQLite

### 4.1. Миграция v1 (DDL)

```sql
-- server/src/db/migrations/001_init.sql
-- PRAGMA journal_mode/synchronous/foreign_keys/busy_timeout выполняются при открытии
-- соединения (connection.ts), а не внутри транзакции миграции; ниже — только DDL.

CREATE TABLE branches (
  id          TEXT    PRIMARY KEY,
  title       TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  summary     TEXT    NOT NULL DEFAULT '',
  color       TEXT    NOT NULL DEFAULT '#64748b'
                      CHECK (color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  sort_order  INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE nodes (
  id              TEXT    PRIMARY KEY,
  branch_id       TEXT    NOT NULL
                          REFERENCES branches (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  title           TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  summary         TEXT    NOT NULL DEFAULT '',
  tier            INTEGER NOT NULL CHECK (tier >= 1),
  xp              INTEGER NOT NULL CHECK (xp > 0),
  requires_json   TEXT    NOT NULL DEFAULT '[]'
                          CHECK (json_valid(requires_json) AND json_type(requires_json) = 'array'),
  required_level  INTEGER NOT NULL DEFAULT 1 CHECK (required_level >= 1),
  status          TEXT    NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft', 'published', 'soon')),
  content_md      TEXT    NOT NULL DEFAULT '',
  practice_md     TEXT    NOT NULL DEFAULT '',
  resources_md    TEXT    NOT NULL DEFAULT '',
  quiz_json       TEXT    CHECK (quiz_json IS NULL
                                 OR (json_valid(quiz_json) AND json_type(quiz_json) = 'object')),
  notes_enabled   INTEGER NOT NULL DEFAULT 1 CHECK (notes_enabled IN (0, 1)),
  search_blob     TEXT    NOT NULL DEFAULT '',
  sort_order      INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_nodes_branch        ON nodes (branch_id);
CREATE INDEX idx_nodes_status        ON nodes (status);
CREATE INDEX idx_nodes_branch_status ON nodes (branch_id, status, sort_order);
CREATE INDEX idx_nodes_tier          ON nodes (tier);

CREATE TABLE achievements (
  id            TEXT    PRIMARY KEY,
  title         TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  summary       TEXT    NOT NULL DEFAULT '',
  icon          TEXT    NOT NULL DEFAULT '',
  criteria_json TEXT    NOT NULL DEFAULT '{}'
                        CHECK (json_valid(criteria_json) AND json_type(criteria_json) = 'object'),
  sort_order    INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE progress (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT    NOT NULL
                       CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

PRAGMA user_version = 1;
```

`sort_order` вместо `order` — `order` в SQLite зарезервирован. `json_valid` и `json_type` — встроенный JSON1 (есть в SQLite из состава `better-sqlite3`).

### 4.2. Инварианты данных

- `status` — только `draft`, `published`, `soon` (CHECK).
- `tier >= 1`, `xp > 0`, `required_level >= 1` (CHECK).
- `branch_id` — FK на `branches.id`, `ON DELETE CASCADE`; дополнительно админ-API блокирует удаление непустой ветки ошибкой 400 `BRANCH_NOT_EMPTY` с числом узлов.
- `requires` — DAG: каждый id существует, циклов нет. CHECK этого не умеет, поэтому проверка в приложении при записи узла и в `/api/admin/validate`; нарушение — 400 `VALIDATION_ERROR` либо ошибка в отчёте валидации.
- `quiz_json` — объект `Quiz`; для `published` и `soon` обязателен, минимум один вопрос; для `draft` допустим `NULL`.
- `notes_enabled` — `0` или `1`.
- `search_blob` — сервер пересчитывает при каждой записи: `(title + ' ' + summary + ' ' + contentMd).toLowerCase()`. SQLite `LIKE` и `lower()` не знают кириллицу, поэтому регистронезависимость обеспечивает JS-нормализация, а запрос ищет по уже нормализованной строке.
- В БД время — ISO-8601 UTC (машинный формат, требует SQLite для лексикографической сортировки); наружу API отдаёт `ДД.ММ.ГГГГ ЧЧ:ММ:СС` через `formatRuDateTime` из `shared`.
- `PRAGMA user_version = 1`; миграции только вперёд, каждая — в транзакции; откат — восстановление файла БД.
- На каждом соединении: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`.
- Только prepared statements (`db.prepare`), пользовательские строки в SQL не склеиваются; statement'ы кэшируются на уровне репозитория.
- Один процесс сервера, без cluster: синхронный `better-sqlite3` сериализует записи, WAL даёт параллельное чтение.
- Строка `progress` одна (`id = 1`); создаётся при старте `INSERT OR IGNORE` с `defaultProgress()`.

### 4.3. Форматы полей

| Поле | Формат | Ограничение |
|---|---|---|
| `branches.id`, `nodes.id`, `achievements.id` | `[a-z0-9][a-z0-9-]{0,63}` | 1–64 символа |
| `title` | строка UTF-8 | 1–200 символов |
| `summary` | строка UTF-8 | 0–500 символов |
| `content_md`, `practice_md`, `resources_md` | markdown UTF-8 | до 200 000 символов каждое |
| `color` | `#RRGGBB` | CHECK GLOB |
| `requires_json` | JSON-массив строк id | до 20 элементов |
| `quiz_json` | JSON-объект `Quiz` | 1–20 вопросов, 3–5 вариантов |

## 5. API-контракты

### 5.1. Общие правила

- База: `/api`; только JSON UTF-8; `Content-Type: application/json` обязателен для тел запросов, иначе 400.
- Все ответы `Cache-Control: no-store`.
- `X-Request-Id`: принимается от клиента (1–64 символа `[A-Za-z0-9._-]`), иначе генерируется UUID v4; всегда возвращается в ответе и попадает в логи.
- `X-Admin-Token` — только там, где даёт доступ; значение сравнивается с `ADMIN_TOKEN` за постоянное время (`crypto.timingSafeEqual`).
- Тело запроса ≤ 1 MB; превышение — 400 `VALIDATION_ERROR`.
- Время в ответах — `ДД.ММ.ГГГГ ЧЧ:ММ:СС` (RU). В БД — ISO-8601 UTC (раздел 4.2).
- Ошибки — единый конверт; HTTP-статус из набора 400/401/404/429/500, поле `code` уточняет причину.
- Сервер не пересчитывает XP, уровень и доступность узлов: он хранит payload прогресса как есть.

### 5.2. GET /api/health

Публично. Ответ 200:

```json
{ "ok": true, "version": "0.1.0" }
```

`version` — semver из корневого `package.json`, тот же, что в `/api/tree`.

### 5.3. GET /api/tree

Публично. Только `published` и `soon`; markdown не отдаётся. Ответ 200:

```json
{
  "branches": [
    { "id": "ml-basics", "title": "Основы машинного обучения", "summary": "База: данные, признаки, модели", "color": "#2563eb", "order": 1 }
  ],
  "nodes": [
    { "id": "ml-basics-01", "branchId": "ml-basics", "title": "Обучение с учителем", "summary": "Постановка задачи", "tier": 1, "xp": 100, "requires": [], "requiredLevel": 1, "status": "published", "locked": false, "order": 1 },
    { "id": "ml-basics-05", "branchId": "ml-basics", "title": "Ансамбли", "summary": "Бэггинг и бустинг", "tier": 3, "xp": 250, "requires": ["ml-basics-01"], "requiredLevel": 2, "status": "soon", "locked": true, "order": 5 }
  ],
  "achievements": [
    { "id": "first-node", "title": "Первый шаг", "summary": "Изучен первый узел", "icon": "spark", "criteria": { "type": "completed_nodes", "count": 1 }, "order": 1 }
  ],
  "version": "0.1.0"
}
```

Поля `TreeNode`: `id`, `branchId`, `title`, `summary`, `tier`, `xp`, `requires`, `requiredLevel`, `status` (`published` или `soon`), `locked`, `order`. Ни `contentMd`, ни `practiceMd`, ни `resourcesMd`, ни `quiz` в ответе нет.

### 5.4. GET /api/tree/full

Только с `X-Admin-Token`. Отдаёт все статусы, включая `draft`, полными объектами: `AdminNode` = `NodeDetail` + `branchId` + `order`. Форма ответа та же: `{branches, nodes, achievements, version}`. Нужен админ-экрану, чтобы не делать N запросов.

### 5.5. GET /api/node/:id

Публично; поведение по статусу — раздел 3. Ответ 200 (для `published`):

```json
{
  "id": "ml-basics-01",
  "title": "Обучение с учителем",
  "summary": "Постановка задачи",
  "tier": 1,
  "xp": 100,
  "requires": [],
  "requiredLevel": 1,
  "status": "published",
  "contentMd": "## Что это\n\nОбучение с учителем — …",
  "practiceMd": "- [ ] Собрать датасет\n- [ ] Обучить baseline",
  "resourcesMd": "- [Курс](https://example.org/course)",
  "quiz": {
    "passScore": 80,
    "questions": [
      { "id": "q1", "prompt": "Что нужно для обучения с учителем?", "options": ["Разметка", "Только признаки", "Только тест"], "correctIndex": 0, "explanation": "Нужны пары «признаки — ответ»." }
    ]
  },
  "notesEnabled": true
}
```

Ровно эти поля, без `branchId` и `order` (они приходят из `/api/tree`). Для `draft` и `soon` без валидного токена — 404 `NOT_FOUND` с тем же телом, что и для неизвестного id.

### 5.6. GET /api/search?q=

Публично; с валидным токеном — все статусы. `q`: 2–100 символов после `trim`, иначе 400. Поиск — `LIKE` по `search_blob` с экранированием `%`, `_`, `\` (`ESCAPE '\'`), запрос нормализуется `toLowerCase()` в JS. Лимит 50 результатов, порядок — `tier`, `sort_order` (ранжирование по полям — этап 3, FTS5).

```json
{
  "query": "ансамбл",
  "results": [
    { "id": "ml-basics-05", "title": "Ансамбли", "summary": "Бэггинг и бустинг", "branchId": "ml-basics", "tier": 3, "status": "published", "locked": false, "snippet": "…бустинг строит композицию слабых моделей…" }
  ]
}
```

`snippet` — до 160 символов простого текста из `contentMd` (markdown-разметка упрощённо снимается), вокруг первого совпадения либо с начала текста.

### 5.7. Прогресс

`GET /api/progress` — публично. Ответ 200:

```json
{
  "completedNodes": ["ml-basics-01"],
  "practiceChecklists": { "ml-basics-01": [true, false] },
  "notes": { "ml-basics-01": "Повторить про переобучение" },
  "spentSkillPoints": [],
  "quizPassed": { "ml-basics-01": 80 },
  "seenAchievements": ["first-node"],
  "lastVisit": "2026-11-30T14:05:00.000Z",
  "formulaVersion": 1
}
```

`PUT /api/progress` — публично, с rate-limit. Тело и ответ — **плоский `ProgressPayload`**: так задано исходным ТЗ (§6: `progress.payload_json`, §8: `GET/PUT /api/progress → Progress`). Сервер не оборачивает payload в envelope и не добавляет `updatedAt` — датой последнего изменения служит `lastVisit`. Клиент нормализует ответ через `lib/api.ts`.

`defaultProgress()` (используется при создании строки и при сбросе): пустые массивы и карты, `lastVisit` — текущее время, `formulaVersion = CURRENT_FORMULA_VERSION`.

Слияние по ключам (сервер не пересчитывает XP):

| Ключ | Правило | Почему |
|---|---|---|
| `completedNodes` | объединение без дублей | изученный узел не «разучивается», удаления в UI нет |
| `spentSkillPoints` | объединение без дублей | потраченное очко не возвращается merge-запросом; возврат — только полный сброс |
| `seenAchievements` | объединение без дублей | показанное достижение не показывается повторно |
| `practiceChecklists` | по `nodeId`: массив запроса заменяет сохранённый; отсутствующие `nodeId` сохраняются | снятие галочки — явное действие и должно сохраняться |
| `notes` | по `nodeId`: значение запроса заменяет сохранённое; `""` удаляет ключ | правка заметки — явное действие |
| `quizPassed` | по `nodeId`: максимум из двух | лучший результат квиза не понижается |
| `lastVisit` | значение запроса | клиент присылает текущее время |
| `formulaVersion` | максимум из двух | старый клиент не откатывает версию формулы |

Лимиты payload: до 2000 элементов в каждом массиве id; до 2000 ключей в каждой карте; массив практики — до 100 значений; заметка — до 10 000 символов; `quizPassed` — целое 0–100; `lastVisit` — `^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$`; `formulaVersion` — целое ≥ 1. Неизвестные ключи — 400 (схема strict), чтобы опечатка не терялась молча.

Неизвестные `nodeId` в прогрессе сохраняются: контент может временно отсутствовать, терять прогресс нельзя.

Rate-limit: 60 запросов в минуту на IP, GET и PUT суммарно, окно скользящее в памяти процесса; при превышении — 429 `RATE_LIMITED`, заголовок `Retry-After: 30`, `details.retryAfterSec = 30`.

### 5.8. Админ-маршруты

Все требуют `X-Admin-Token`. Если `ADMIN_TOKEN` не задан, сервер стартует, но админ-маршруты отвечают 401 с сообщением «Админ-доступ отключён: ADMIN_TOKEN не задан», в лог — warning `admin.disabled`.

| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/api/admin/branches` | — | `{branches}` |
| GET | `/api/admin/branches/:id` | — | `Branch` |
| POST | `/api/admin/branches` | `BranchInput` | 201, `Branch` |
| PUT | `/api/admin/branches/:id` | `BranchInput` без `id` | `Branch` |
| DELETE | `/api/admin/branches/:id` | — | `{ok:true, id}`; 400 `BRANCH_NOT_EMPTY`, `details.nodeCount` |
| GET | `/api/admin/nodes` | — | `{nodes}` (`AdminNode[]`) |
| GET | `/api/admin/nodes/:id` | — | `AdminNode` |
| POST | `/api/admin/nodes` | `NodeInput` | 201, `AdminNode` |
| PUT | `/api/admin/nodes/:id` | `NodeInput` без `id` | `AdminNode` |
| DELETE | `/api/admin/nodes/:id` | — | `{ok:true, id}` |
| GET | `/api/admin/achievements` | — | `{achievements}` |
| GET | `/api/admin/achievements/:id` | — | `Achievement` |
| POST | `/api/admin/achievements` | `AchievementInput` | 201, `Achievement` |
| PUT | `/api/admin/achievements/:id` | `AchievementInput` без `id` | `Achievement` |
| DELETE | `/api/admin/achievements/:id` | — | `{ok:true, id}` |
| GET | `/api/admin/validate` | — | отчёт валидации |
| GET | `/api/admin/export` | — | бандл экспорта |
| POST | `/api/admin/import` | `{mode, data}` | итог импорта |
| GET | `/api/admin/progress` | — | `{items: AdminProgressRecord[]}` |
| POST | `/api/admin/progress/reset` | — | `{ok:true, removed}` |

`PUT` с `id` в теле, не совпадающим с путём, — 400. `DELETE` ветки с узлами — 400 `BRANCH_NOT_EMPTY`, `details.nodeCount` (защита от «висячих» узлов; в UI перед удалением показывается подтверждение). Удаление узла, на который ссылаются `requires` других узлов, — 400 `VALIDATION_ERROR` со списком зависимых id.

`GET /api/admin/validate` — всегда 200, даже при ошибках:

```json
{
  "ok": false,
  "counts": { "branches": 8, "nodes": 141, "published": 120, "soon": 21, "draft": 0, "achievements": 12, "nodesWithoutQuiz": 0 },
  "errors": [
    { "code": "REQUIRES_UNKNOWN", "path": "nodes.ml-basics-07.requires[0]", "message": "узел ml-basics-99 не существует" }
  ],
  "warnings": [
    { "code": "NODE_COUNT", "path": "nodes", "message": "узлов 140, ожидается 141" }
  ]
}
```

Коды ошибок валидации: `REQUIRES_UNKNOWN`, `REQUIRES_CYCLE`, `BRANCH_UNKNOWN`, `QUIZ_MISSING`, `QUIZ_INVALID`, `CONTENT_EMPTY`, `TIER_INVALID`, `XP_INVALID`, `ID_DUPLICATE`, `ACHIEVEMENT_CRITERIA_INVALID`. Предупреждения: `NODE_COUNT`, `CONTENT_SHORT`, `QUIZ_TOO_SHORT`. Жёсткие ошибки — целостность; недобор до 141 узла в Этапе 1 — предупреждение, а не блокировка.

`GET /api/admin/export`:

```json
{ "schemaVersion": 1, "exportedAt": "30.11.2026 14:05:00", "branches": [], "nodes": [], "achievements": [] }
```

`nodes` — полные `AdminNode` с markdown и квизом. Прогресс в бандл не входит: у него отдельный сброс.

`POST /api/admin/import` — тело `{ "mode": "merge", "data": { …бандл… } }`; `mode`: `merge` (upsert по id) или `replace` (удалить всё и вставить). Сначала валидация: при ошибках — 400 `IMPORT_INVALID`, `details.errors`; предупреждения не блокируют и возвращаются в ответе. Применение — одной транзакцией, прогресс не трогается. Ответ:

```json
{ "mode": "merge", "inserted": 141, "updated": 0, "deleted": 0, "warnings": [] }
```

`schemaVersion` не равен 1 — 400 `SCHEMA_VERSION_UNSUPPORTED`, `details.expected = 1`.

`POST /api/admin/progress/reset` — payload становится `defaultProgress()`, `updatedAt` — текущее время.

### 5.9. Ошибки

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Тело запроса не соответствует схеме", "details": { "path": "payload.notes.ml-basics-01", "message": "больше 10000 символов" } } }
```

| HTTP | code | Когда |
|---|---|---|
| 400 | `VALIDATION_ERROR` | схема, параметры, тело, лимиты |
| 400 | `BRANCH_NOT_EMPTY` | удаление ветки с узлами |
| 400 | `SCHEMA_VERSION_UNSUPPORTED` | импорт бандла другой версии |
| 400 | `IMPORT_INVALID` | импорт не прошёл валидацию |
| 401 | `UNAUTHORIZED` | нет или неверный `X-Admin-Token`, админ отключён |
| 404 | `NOT_FOUND` | нет узла/ветки/достижения, скрытый статус без токена |
| 429 | `RATE_LIMITED` | превышен лимит `/api/progress` |
| 500 | `INTERNAL_ERROR` | непредвиденная ошибка; `details.requestId` для поиска в логах |

500 не раскрывает stack и текст SQL; stack — только в лог.

### 5.10. Контракты TypeScript (`shared/src/types.ts`)

```ts
export type NodeStatus = 'draft' | 'published' | 'soon';

export interface Branch {
  id: string;
  title: string;
  summary: string;
  color: string;
  order: number;
}

export interface TreeNode {
  id: string;
  branchId: string;
  title: string;
  summary: string;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  status: 'published' | 'soon';
  locked: boolean;
  order: number;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
}

export interface Quiz {
  passScore: number; // в Этапе 1 — всегда 80
  questions: QuizQuestion[];
}

export interface NodeDetail {
  id: string;
  title: string;
  summary: string;
  tier: number;
  xp: number;
  requires: string[];
  requiredLevel: number;
  status: NodeStatus;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  quiz: Quiz | null; // null только у draft
  notesEnabled: boolean;
}

export interface AdminNode extends NodeDetail {
  branchId: string;
  order: number;
}

export type AchievementCriteria =
  | { type: 'completed_nodes'; count: number }
  | { type: 'level'; level: number }
  | { type: 'branch_completed'; branchId: string }
  | { type: 'quiz_perfect'; count: number }
  | { type: 'all_practice'; nodeId: string };

export interface Achievement {
  id: string;
  title: string;
  summary: string;
  icon: string;
  criteria: AchievementCriteria;
  order: number;
}

export interface TreeResponse {
  branches: Branch[];
  nodes: TreeNode[];
  achievements: Achievement[];
  version: string;
}

export interface ProgressPayload {
  completedNodes: string[];
  practiceChecklists: Record<string, boolean[]>;
  notes: Record<string, string>;
  spentSkillPoints: string[];
  quizPassed: Record<string, number>; // лучший результат, проценты 0–100
  seenAchievements: string[];
  lastVisit: string; // ДД.ММ.ГГГГ ЧЧ:ММ:СС
  formulaVersion: number; // CURRENT_FORMULA_VERSION
}

export interface ProgressResponse {
  payload: ProgressPayload;
  updatedAt: string; // ДД.ММ.ГГГГ ЧЧ:ММ:СС
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

export interface BranchInput { id: string; title: string; summary: string; color: string; order: number; }
export type BranchPatch = Omit<BranchInput, 'id'>;
export type NodeInput = AdminNode;
export type NodePatch = Omit<AdminNode, 'id'>;
export interface AchievementInput { id: string; title: string; summary: string; icon: string; criteria: AchievementCriteria; order: number; }
export type AchievementPatch = Omit<AchievementInput, 'id'>;
```

## 6. Прогресс, XP и квизы

### 6.1. XP и уровень

Считает только клиент, на данных из `/api/tree`:

```ts
export function xpForLevel(level: number): number {
  return Math.round(100 * Math.pow(level, 1.5)); // прирост с уровня level на level + 1
}

export function xpToReach(level: number): number {
  let sum = 0;
  for (let k = 1; k < level; k += 1) sum += xpForLevel(k);
  return sum; // суммарный XP, чтобы достичь уровня level
}

export function computeLevel(xp: number): number {
  let level = 1;
  while (xp >= xpToReach(level + 1)) level += 1;
  return level;
}
```

| Уровень | XP для достижения | Прирост до следующего |
|---|---|---|
| 1 | 0 | 100 |
| 2 | 100 | 283 |
| 3 | 383 | 520 |
| 4 | 903 | 800 |
| 5 | 1703 | 1118 |
| 6 | 2821 | 1470 |

Пороги считаются суммой округлённых приростов — результат детерминирован в JS и не зависит от сервера. `totalXp` = сумма `node.xp` по `completedNodes`; неизвестные id в сумму не входят, но из payload не удаляются.

### 6.2. Очки навыков

`availableSkillPoints = level - 1 - spentSkillPoints.length` (решение-8). В интерфейсе показывается `Math.max(0, availableSkillPoints)`; отрицательное значение — признак рассинхронизации, клиент пишет warning в консоль и показывает 0.

Семантика траты — **по исходному ТЗ пользователя, §5.3**: SP тратятся на пассивки (бонус XP, скип вопроса, elective, тема карты), а **не на доступ к контенту**. Альтернативная трактовка «1 SP = 1 открытый узел» была предложением архитектора (`вопрос-2`), владельцем не принята и из контракта исключена. `spentSkillPoints` хранит ids купленных пассивок.

### 6.3. Узел: открытие, изучение, квиз

- Узел открыт, когда все `requires` в `completedNodes` и `level >= requiredLevel`. SP в доступности не участвует (ТЗ §5.3); пассивки на SP — Этап 4.
- Кнопка «Изучено» доступна, когда узел открыт и квиз пройден (`score >= 80`). Нажатие добавляет id в `completedNodes`, начисляет XP.
- Практические чек-листы — трекинг, а не условие завершения: они не блокируют «Изучено».
- Квиз: `score = round(correct / total * 100)`, `passed = score >= passScore` (80). `quizPassed[nodeId]` хранит лучший результат независимо от прохождения; «пройден» = значение ≥ 80.
- Провал: повтор через 30 секунд. Кулдаун — клиентский, `sessionStorage` ключ `quizCooldown:<nodeId>` (epoch ms); перезагрузка страницы кулдаун сбрасывает — принято для Этапа 1.
- Ответы квиза приходят в payload узла (`correctIndex`) и проверяются на клиенте. Это осознанный компромисс localhost-only (риск-5): серверная проверка — этап 4.

### 6.4. formulaVersion

`CURRENT_FORMULA_VERSION = 1` в `shared/src/formulas.ts`. При загрузке прогресса, если `payload.formulaVersion !== CURRENT_FORMULA_VERSION`:

1. История сохраняется: `completedNodes`, `practiceChecklists`, `notes`, `quizPassed`, `seenAchievements`.
2. `spentSkillPoints` очищается (очки могли быть посчитаны по старой формуле).
3. `formulaVersion` ставится текущей, клиент показывает уведомление и сохраняет payload.

Сервер при merge берёт максимум версий и ничего не пересчитывает.

### 6.5. Достижения

Критерии вычисляются на клиенте после каждого изменения payload; достижение показывается один раз, затем id уходит в `seenAchievements`. Типы критериев — `AchievementCriteria` (раздел 5.10). Сервер критерии не проверяет и начисление не подтверждает (риск-5).

## 7. Логирование

### 7.1. Конфигурация pino

```ts
import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  messageKey: 'message',
  timestamp: () => `,"timestamp":"${formatRuDateTime(new Date())}"`,
  formatters: { level: (label) => ({ level: label }) },
  redact: {
    paths: ['req.headers["x-admin-token"]', 'headers["x-admin-token"]', '*.adminToken', '*.password', '*.token', '*.cookie'],
    censor: '[REDACTED]',
  },
});

export const apiLog = logger.child({ module: 'api' });
export const dbLog = logger.child({ module: 'db' });
export const adminLog = logger.child({ module: 'admin' });
```

`formatRuDateTime` — из `shared`: `ДД.ММ.ГГГГ ЧЧ:ММ:СС`. При Fastify используется встроенный pino (`loggerInstance`) с теми же опциями; `genReqId` берёт `X-Request-Id` или `randomUUID()`.

### 7.2. Поля и границы

Обязательные поля записи: `timestamp`, `level`, `module`, `message`, `context`. `module` — `api`, `db`, `admin`, `migration`, `server`.

- info на границах API: вход (`request.started`) и выход (`request.completed`) с `context: {requestId, method, path, status, durationMs}`.
- error для 5xx и исключений: `context.err` с `type`, `message`, `stack` (pino-сериализатор `err`).
- warn для 401, 429 и отключённого админ-доступа.
- debug для SQL — только имя statement'а и длительность, без параметров (в параметрах могут быть заметки пользователя).
- Каждая запись в рамках запроса — через child-logger с `requestId`; correlation id сквозной: HTTP → репозиторий → ошибка.

### 7.3. Секреты и PII

В логи не попадают: значение `ADMIN_TOKEN`, заголовки `X-Admin-Token`, `Authorization`, `Cookie`, содержимое `notes`, полный payload прогресса. Разрешено логировать только агрегаты: `notesCount`, `completedCount`, `payloadBytes`. Пользовательских персональных данных в Этапе 1 нет; единственные данные — прогресс, он логируется только числами.

### 7.4. Примеры записей

```json
{"timestamp":"30.11.2026 14:05:12","level":"info","module":"api","message":"request.completed","context":{"requestId":"7f3c1a2e-9b44-4c1e-8a10-2f6d5e9c0b11","method":"GET","path":"/api/tree","status":200,"durationMs":4}}
{"timestamp":"30.11.2026 14:05:13","level":"error","module":"api","message":"request.failed","context":{"requestId":"1c9d7e55-3a02-4f6b-9d21-8e4b0c7a5f30","method":"PUT","path":"/api/progress","status":500,"durationMs":12,"err":{"type":"SqliteError","message":"database is locked","stack":"SqliteError: database is locked\n    at …"}}}
```

## 8. Риски

### Риск 1. React Flow на 141 узле
<!-- @единица id=риск-1 вид=риск приоритет=высокий триггер="профилирование карты на фикстуре 141 узла" -->

Проявление: просадка FPS, память и время первого рендера при 141 узле и рёбрах `requires`.

Мера: рендерить только активную ветку (≤ 30 узлов); `onlyRenderVisibleElements`; `nodeTypes` и массивы `nodes`/`edges` мемоизированы; координаты детерминированы из `tier` и `order`, авто-layout на каждый рендер не запускается; анимации на графе выключены. В Этапе 1 — профилирование на фикстуре 141 узла; режим «все ветки» — этап 3.

Остаточный риск: «показать всё» на 141 узле останется тяжёлым — это отдельный режим с упрощённой отрисовкой.

### Риск 2. Безопасность markdown
<!-- @единица id=риск-2 вид=риск приоритет=высокий триггер="первый рендер пользовательского markdown" -->

Проявление: XSS через HTML, `javascript:`-ссылки, внешние изображения.

Мера: `react-markdown` + `remark-gfm` + `rehype-sanitize` со схемой; `skipHtml`; разрешённые схемы ссылок — `http`, `https`, `mailto`; внешние ссылки `target="_blank" rel="noopener noreferrer"`; тест с `<script>`, `onerror`, `javascript:` в контенте узла. В прод-сборке — `Content-Security-Policy: default-src 'self'`.

### Риск 3. Утечка админ-токена
<!-- @единица id=риск-3 вид=риск приоритет=высокий триггер="появление админ-экрана в браузере" -->

Проявление: токен в localStorage, URL, логах, истории браузера или расширениях.

Мера: только `sessionStorage` (ключ `ai-teacher.adminToken`), только заголовок `X-Admin-Token`, никогда не query-параметр; redaction в pino; сравнение `timingSafeEqual`; при 401 токен стирается; вкладка закрыта — токен исчез. `ADMIN_TOKEN` короче 32 символов — предупреждение при старте.

### Риск 4. Нативная сборка better-sqlite3
<!-- @единица id=риск-4 вид=риск приоритет=высокий триггер="npm ci на чистой машине или сборка образа" -->

Проявление: нет prebuild под Node 26 (локально) или под ABI образа; ошибка `node-gyp` без toolchain.

Мера: версия `better-sqlite3` фиксируется в lockfile; проверка `npm ci` на чистой машине до начала разработки; локально при отсутствии prebuild — Python и VS Build Tools; в Docker builder-стадия `node:22-bookworm-slim` + `python3 make g++`, runtime без toolchain; alpine не используется. Если prebuild под Node 26 недоступен и toolchain недоступен — перейти на Node 24 LTS локально (решение владельца, меняет факт-1).

### Риск 5. Клиент — источник истины прогресса
<!-- @единица id=риск-5 вид=риск приоритет=обычный триггер="выход приложения за пределы localhost" -->

Проявление: XP, уровень, квизы и достижения считает клиент; ответы квиза видны в payload; прогресс можно подменить через devtools.

Мера: сервер слушает только loopback, наружу не публикуется; при выходе за localhost (этап 4) — серверная проверка квизов и пересчёт XP. Остаточный риск для Этапа 1 принят осознанно.

### Риск 6. Прогресс в одном файле без автобэкапа
<!-- @единица id=риск-6 вид=риск приоритет=обычный триггер="удаление server/data/app.db" -->

Проявление: потеря прогресса и контента при удалении или повреждении файла БД; автоматического бэкапа в Этапе 1 нет.

Мера: файл БД вне git; перед массовыми изменениями — `GET /api/admin/export`; восстановление — `POST /api/admin/import`; ручная копия файла. Автоматический бэкап и расписание — этап 3.

## 9. Открытые вопросы

### Вопрос 1. Фреймворк HTTP-сервера
<!-- @единица id=вопрос-1 вид=вопрос ответственный=владелец -->

Рекомендация — Fastify: встроенный pino закрывает логирование и request id без `pino-http`, есть JSON-схемы. Альтернатива — Express 5 (знакомее, `express.static` и `express.json` из коробки). Контракты API от фреймворка не зависят; выбор влияет на зависимости и структуру `server/src`.

### Вопрос 2. Семантика очков навыков
<!-- @единица id=вопрос-2 вид=вопрос ответственный=владелец -->

Рабочая трактовка: 1 SP = 1 открытый узел (`spentSkillPoints`), изучение — отдельное действие (`completedNodes`). Альтернатива: SP — отдельная валюта, не влияющая на доступ к узлам; тогда `spentSkillPoints` ни на что не влияет и его место в модели нужно пересмотреть. Подтвердить трактовку или назвать другую.

### Вопрос 3. Governance-список зависимостей
<!-- @единица id=вопрос-3 вид=вопрос ответственный=владелец -->

В `~/.zcode/governance/allowed-stack.json` нет: `better-sqlite3`, `pino`, `@xyflow/react`, `react-markdown`, `remark-gfm`, `rehype-sanitize`, `vite`, `@vitejs/plugin-react`. Часть продиктована задачей (SQLite, pino, React Flow, sanitize), часть — стандартный инструментарий React. Нужно решение: внести в governance и зафиксировать ADR или заменить на аналоги из списка.

### Вопрос 4. Конвейер наполнения контентом
<!-- @единица id=вопрос-4 вид=вопрос ответственный=владелец -->

Этап 2: как 141 узел попадает в базу — markdown-файлы в репозитории и импорт через `/api/admin/import` (версионируемо, ревьюится в git) или ручное заполнение через админ-экран (быстрее для одного автора, но контент живёт только в БД). Ответ влияет на формат бандла импорта и на структуру каталога контента; схема БД одинакова в обоих случаях.

## 10. Передача developer и критерии приёмки

### 10.1. Порядок работ

1. Каркас: workspaces, `tsconfig.base.json`, `shared` с типами и формулами, тесты формул.
2. Сервер: соединение с БД, миграция v1, репозитории, публичные маршруты, затем админские, прогресс, поиск.
3. Клиент: API-клиент, карта (активная ветка), карточка узла, прогресс и квиз, заметки, достижения, админ-экран.
4. Docker: multi-stage, builder с toolchain, publish только на loopback.
5. Проверки: unit, integration на временной БД, smoke UI, прогон `/api/admin/validate` на фикстуре 141 узла.

### 10.2. Критерии приёмки

- КОГДА база пуста, сервер стартует и `GET /api/health` отдаёт 200 с `ok: true`.
- КОГДА узел `draft`, публичный `GET /api/node/:id` отдаёт 404 с тем же телом, что и для неизвестного id.
- КОГДА узел `soon`, `GET /api/tree` отдаёт его с `locked: true` и без markdown, а `GET /api/node/:id` без токена — 404.
- КОГДА два `PUT /api/progress` приходят подряд, второй не теряет данные первого (merge по ключам из 5.7).
- КОГДА в payload `formulaVersion` меньше текущей, клиент сохраняет историю и очищает `spentSkillPoints`.
- КОГДА в markdown узла есть `<script>` или `javascript:`-ссылка, страница рендерится без выполнения скрипта.
- КОГДА админ-маршрут вызывается без `X-Admin-Token`, ответ — 401, а токен не появляется в логах.
- КОГДА запросов к `/api/progress` больше 60 в минуту, ответ — 429 с `Retry-After`.
- КОГДА фикстура из 141 узла загружена, `/api/admin/validate` возвращает `ok: true`, а карта открывается без зависаний (активная ветка).

### 10.3. Что не делать в Этапе 1

Контент 141 узла, FTS5, аутентификацию пользователей, i18n, публичный хостинг, серверный пересчёт XP, авто-бэкап БД.

### 10.4. Изменение контракта

Любое расхождение с этим документом — новая версия (0.2, 0.3, …) с записью причины; принятые решения не переписываются, а замещаются (`статус=замещено`, `замена`). Разметку единиц правит только сессия из ключа `сессия`; приёмку фиксирует проверяющий (`проверка=`).

Коммиты реализации Этапа 1 помечаются `[ПРОЕКТ-phase1-contracts]`; подробная нарезка работ с задачами и метками `[ДОК#задача-N]` — отдельный план этапа, он появится до старта кода.

