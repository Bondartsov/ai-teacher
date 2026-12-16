---
id: ПРОЕКТ-phase1-contracts
тип: проект
статус: принято
версия: 0.5
обновлён: 16.12.2026
владелец: заказчик проекта
область: архитектура
метки: [архитектура, контракты, api, sqlite, прогресс, логирование, авторизация, main]
---
# Контракты этапа 1 — «Карта компетенций по ИИ» (версия фактической реализации)

Версия 0.5 от 16.12.2026. Источник истины — состояние `main` на 16.12.2026: база `093772a` и исправления 16.12.2026. Документ описывает то, что реально отвечает сервер и показывает клиент, включая волну авторизации, смену схемы на v5, сид из проверенного снимка БД и портал авторизации «Врата Меридиана».

## 1. Область, стек и окружение

### 1.1. Что реализовано

- npm workspaces `shared`, `server`, `web`; общий `tsconfig.base.json`; Node ≥ 22.
- Сервер: Fastify, SQLite через `better-sqlite3` (fallback `node:sqlite` в `server/src/sqlite.ts`, WAL), схема версии 5, публичные и админ-маршруты, прогресс, попытки квизов, активность, поиск, health, журнал логов в базе.
- Авторизация: регистрация и вход по логину/паролю, серверные cookie-сессии (`st_session`), CSRF-защита, лимиты частоты, персональный прогресс по сессии, роли `user`/`admin`; админ-маршруты доступны по `X-Admin-Token` или сессии с ролью `admin`; админка пользователей.
- Клиент: React SPA с самописной радиальной картой ветвей, правой панелью ветви, центральной модалкой узла с вкладками, квизами, профилем, поиском, порталом входа/регистрации «Врата Меридиана» (`AuthPortal`/`AuthAstrolabe`, `AtlasBackdrop`, темы, `prefers-reduced-motion`, skip-link), `ErrorBoundary`, `ToastHost` и лениво загружаемой админкой (`/admin`, `.admin-shell`/`AdminBackdrop`, адаптивный master-detail в «Пользователях», раздел `/admin/texts`).
- Контент узлов живёт в базе; актуальный источник сида — `server/src/seed-snapshot.json` (`server/src/seed-snapshot.ts`), старые `seed-data.ts`, `seed-content.ts`, `quiz-bank.ts` помечены `@deprecated`; строки интерфейса — в `web/src/locales/ru.ts`. Даты в API — машинные ISO-строки, человеку их показывает только интерфейс в формате `ДД.ММ.ГГГГ`.
- Запуск локально и в Docker; по умолчанию сервер слушает только `127.0.0.1`. Шаблон окружения без секретов — `.env.example`.
- Проверки: `npm run typecheck`, `npm run verify:sanitize`, `npm test` (362 теста в 53 файлах на 16.12.2026), `npm run build`; CI — `.github/workflows/ci.yml` (typecheck, sanitize, тесты, сборка).
- CSP: хэш инлайн-скрипта темы и dev-преамбулы react-refresh в `web/index.html`, а также HTTP-заголовок `Content-Security-Policy` и базовые security-заголовки в `server/src/app.ts`. Скрипт темы однострочный, поэтому хэш не зависит от CRLF/LF.

### 1.2. Переменные окружения

| Переменная | Значение по умолчанию | Назначение |
|---|---|---|
| `ADMIN_TOKEN` | не задан | токен админ-API; без него админ-маршруты отвечают 401 |
| `PORT` | `3000` | порт HTTP-сервера |
| `HOST` | `127.0.0.1` | адрес слушателя; в Docker — `0.0.0.0`, но порт проброшен только на loopback |
| `DB_PATH` | `./data/app.db` | файл базы, относительно корня репозитория |
| `LOG_LEVEL` | `info` | уровень pino |
| `NODE_ENV` | `development` | режим работы |
| `CORS_HOSTS` | `localhost,127.0.0.1` | список hostname, которым разрешён непустой Origin, и хосты для CSRF-проверки |
| `QUIZ_PASS_THRESHOLD` | `80` | порог сдачи квиза, целое 1..100; отдаётся клиенту в `/api/tree` |
| `COOKIE_SECURE` | не задан | `1` включает флаг `Secure` у cookie сессии; при HTTPS обязателен |
| `TRUST_PROXY` | `false` | доверие к `X-Forwarded-For`: `false`/`true`, число hop'ов или список IP/подсетей через запятую для reverse proxy |
| `LOG_PRETTY` | не задан | `1` включает человекочитаемый вывод pino (только вне `production`) |

Конфиг читает `.env` из корня и из каталога `server`, не перетирая уже заданные переменные окружения. Шаблон переменных без секретов — `.env.example` в корне.

Docker: `docker-compose.yml` пробрасывает `TRUST_PROXY` и `QUIZ_PASS_THRESHOLD` (дефолт `80`), а `ADMIN_TOKEN` обязателен (без него compose не стартует). Предупреждение по SQLite WAL и bind mount: не открывать и не писать `data/app.db` и `*.db-wal/shm` с Windows-хоста при работающем контейнере — WAL через bind mount повреждается; для правок и проверок останавливать контейнер или делать бэкап, либо работать через API/`docker exec`.

### 1.3. Файловая карта (фактическая)

```text
ai_teacher/
├── package.json                 # workspaces, скрипты dev/build/typecheck/test/verify:sanitize/seed
├── .env.example                 # шаблон переменных окружения без секретов
├── docker-compose.yml           # publish 127.0.0.1:${PORT:-3000}:3000; TRUST_PROXY, QUIZ_PASS_THRESHOLD (80)
├── Dockerfile
├── .github/workflows/ci.yml     # typecheck → verify:sanitize → test → build
├── docs/
│   ├── phase1-contracts.md      # этот документ
│   ├── admin-manual.md
│   └── design/skill-tree-visual-v2.md
├── shared/src/
│   ├── index.ts                 # типы, лимиты квиза, прогрессия, ProgressPayload
│   ├── auth.ts                  # контракты пользователей/статистики/кодов API (UserStats.passedQuizCount)
│   └── progression.ts           # чистые функции XP/уровней/бейджей (computeXp, deriveBadges)
├── server/
│   ├── schema.sql               # идемпотентная схема версии 5
│   ├── scripts/                 # batch-patch.mjs, migrate-quiz-explanation.mjs
│   └── src/
│       ├── index.ts             # конфиг, БД, очистка сессий, сид, listen
│       ├── config.ts            # zod-валидация окружения, разбор TRUST_PROXY
│       ├── app.ts               # Fastify, security-заголовки, gate, CORS, rate limit, статика, bad_path
│       ├── db.ts                # Store: репозитории, прогресс, активность, пользователи, сессии, ревизии (PRAGMA journal_mode=WAL)
│       ├── sqlite.ts            # адаптер better-sqlite3 / node:sqlite
│       ├── logger.ts            # pino (stdout + durable таблица logs)
│       ├── auth.ts              # adminGuard, isAdminRequest, timing-safe токен
│       ├── password.ts          # scrypt-хэши, проверка пароля и логина
│       ├── session.ts           # cookie-сессии, CSRF, issue/revoke
│       ├── http/cookies.ts      # parse/serialize cookie
│       ├── rate-limits.ts       # пресеты лимитов auth-роутов
│       ├── days.ts              # UTC-дни, валидация визитов/активности
│       ├── validate.ts          # валидатор графа (errors/warnings)
│       ├── reorder.ts           # перестановка узлов, свежие ID, алиасы, ревизии
│       ├── seed.ts              # сид из снимка; --quiz-only [--apply]
│       ├── seed-snapshot.ts     # загрузчик seed-snapshot.json (актуальный источник сида)
│       ├── seed-snapshot.json   # снимок живой БД: 12 ветвей, 170 узлов, 8 достижений
│       ├── seed-data.ts, seed-content.ts, quiz-bank.ts  # @deprecated, только совместимость
│       ├── cli/admin-promote.ts # повышение роли admin вне API
│       └── routes/{tree,node,search,progress,auth,me,admin,admin-users}.ts
└── web/src/
    ├── main.tsx                 # точка входа React
    ├── App.tsx                  # роуты, lazy-админка, Suspense, ErrorBoundary
    ├── pages/{Home,Login,Register,Profile,Search}.tsx
    ├── admin/{AdminShell,AdminUI,Dashboard,BranchesAdmin,BranchEditor,NodesAdmin,NodeEditor,TextsAdmin,AchievementsAdmin,ValidateAdmin,DataAdmin,UsersAdmin,RevisionsPanel}.tsx  # AdminShell: .admin-shell, AdminBackdrop, TokenGate
    ├── admin/{dirtyGuard,hooks,nodeDraft,quizDraft}.ts
    ├── hooks/useTree.ts
    ├── components/{AuthPortal,AuthAstrolabe,AtlasBackdrop,AuthGate,Layout,NodePanel,NodeModal,Quiz,Markdown,BranchIcon,ErrorBoundary,ToastHost}.tsx
    ├── lib/{api,auth,progression,types,format,visits,quizCooldown,quizScore,queryClient,color,adminToken}.ts
    ├── store/{useAppStore,useAuthStore,pendingSave}.ts
    ├── locales/ru.ts            # все видимые строки
    └── styles/{index,meridian}.css
```

## 2. Решения владельца (история)

### Решение 1. Хостинг — только localhost
<!-- @единица id=решение-1 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «хостинг localhost-only».

Следствия в текущей реализации: локальный сервер слушает `127.0.0.1` по умолчанию; контейнер слушает `0.0.0.0` внутри сети, но publish ограничен loopback. С волны авторизации у приложения есть пользовательские аккаунты и персональный прогресс по сессии; для внешнего доступа потребуется reverse proxy с HTTPS, `COOKIE_SECURE=1` и настроенным `TRUST_PROXY`.

### Решение 2. Квизы — у всех 141 узла
<!-- @единица id=решение-2 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «квизы предусмотрены для ВСЕХ 141 узла».

Следствия: квиз — массив вопросов в `NodeDetail.quiz` и `quiz_json`; опубликовать узел без теории или квиза нельзя (`publish_incomplete`, F-09). Допустим пустой массив у `draft` и `soon`; порог сдачи задаётся `QUIZ_PASS_THRESHOLD` (по умолчанию 80) и приходит клиенту в `/api/tree`. В актуальном снимке на 16.12.2026 — 170 узлов (все `published`) и 868 вопросов (669 `single`, 176 `multi`, 23 `checklist`).

### Решение 3. Язык интерфейса — только русский
<!-- @единица id=решение-3 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «язык RU-only (все строки в `locales/ru.ts`)».

Следствия: строки интерфейса лежат в `web/src/locales/ru.ts`, i18n-библиотеки нет. В API и базе даты — машинные ISO-строки; формат `ДД.ММ.ГГГГ ЧЧ:ММ:СС` применяется только при показе человеку.

### Решение 4. Заметки к узлам есть
<!-- @единица id=решение-4 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Следствия: заметки — plain text в `ProgressPayload.notes` по `nodeId`, отдельной таблицы нет. Лимит одной заметки — 20000 символов.

### Решение 5. Старт с пустого контента
<!-- @единица id=решение-5 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «готовых markdown-черновиков нет, стартуем пустыми».

Следствия: сид применяется только к пустой базе при старте или командой `npm run seed --workspace server`. Актуальный источник — снимок проверенной живой БД `server/src/seed-snapshot.json` (загрузчик `server/src/seed-snapshot.ts`, синхронизирован с живой БД 16.12.2026): 12 ветвей, 170 узлов (все `published`), 8 достижений, 868 вопросов (669 `single`, 176 `multi`, 23 `checklist`); у всех 170 узлов есть контент, практика и квиз, `resourcesMd` заполнен у 80 узлов. Старые `seed-data.ts`, `seed-content.ts`, `quiz-bank.ts` помечены `@deprecated` и оставлены только для обратной совместимости.

### Решение 6. Пакетный менеджер — npm workspaces
<!-- @единица id=решение-6 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «npm workspaces (`shared`, `server`, `web`), а не pnpm (pnpm/corepack в окружении нет)».

Следствия: один `package-lock.json` в корне; запуск по пакетам через `npm run <script> --workspace <пакет>`.

### Решение 7. Docker-образ на базе node:22-bookworm-slim
<!-- @единица id=решение-7 вид=решение ответственный=владелец статус=принято принято=30.11.2026 проверка="решение владельца" -->

Дословно: «Node 26 локально, Docker-образ на базе `node:22-bookworm-slim` из-за нативного `better-sqlite3`».

Следствия: builder-стадия ставит toolchain для нативной сборки, runtime — без него; `tsx` является production-зависимостью server, devDependencies в runtime отсекаются `npm prune --omit=dev`; alpine не используется.

### Решение 8. Формула очков навыков — допущение
<!-- @единица id=решение-8 вид=решение ответственный=архитектор метки=допущение -->

Допущение, не решение владельца: доступные очки навыков считаются как уровень минус единица за вычетом числа потраченных (`spentSkillPoints`). Отдельного подтверждения формулы нет.

### Факт 1. Окружение разработки
<!-- @единица id=факт-1 вид=факт -->

Локально используется Node 26 и npm; `pnpm` и `corepack` отсутствуют. `better-sqlite3` требует нативной сборки или предсобранного бинарника. Docker доступен. Отсюда npm workspaces и отдельный образ на Node 22 LTS.

## 3. Статусы и видимость

| Статус | Смысл | Кто видит |
|---|---|---|
| `draft` | узел или ветвь в работе | только админ (токен или admin-сессия) |
| `published` | материал готов | все авторизованные, при выполненных зависимостях |
| `soon` | анонс без контента | все видят карточку с замком, материал не отдаётся |

### Факт 2. Кросс-фильтр ветвей и узлов
<!-- @единица id=факт-2 вид=факт -->

Публичный узел считается таковым, только если и узел, и его ветвь имеют статус `published` (F-04). Это правило применяется в `/api/tree`, `/api/node/:id` и `/api/search`: поиск индексирует только `published`-узлы опубликованных ветвей (закрытый `soon`-узел не отдаёт сниппет контента). Валидатор помечает опубликованный узел под неопубликованной ветвью предупреждением `published_under_nonpublished_branch`. Статус `soon` у ветви анонсирует саму ветвь на карте, но её узлы в публичное дерево не попадают; узел `soon` под опубликованной ветвью виден как закрытый.

`locked` в ответе дерева — серверный признак анонса (`soon` узла или ветви). Блокировка по `requires` и `requiredLevel` считается клиентом и в API не передаётся. Скрытый узел и неизвестный id дают одинаковое тело 404.

## 4. Схема базы данных (версия 5)

### 4.1. Таблицы

### Факт 3. Структура схемы
<!-- @единица id=факт-3 вид=факт -->

Схема в `server/schema.sql` идемпотентна, применяется при каждом старте и не удаляет данные. Даты хранятся в машинном ISO-формате. Таблицы:

| Таблица | Ключ | Назначение |
|---|---|---|
| `branches` | `id` | ветви: заголовок, иконка, цвет, описание, координаты, `required_level`, `status`, `sort_order` |
| `nodes` | `id` | узлы: `branch_id`, контент, `tier`, `xp`, `requires_json`, `required_level`, координаты, `status`, `achievement_id`, `quiz_json`, `sort_order`, `version` |
| `achievements` | `id` | бейджи: `condition_json` строкой, `hidden`, метаданные |
| `node_revisions` | `(node_id, version)` | история правок узлов: полный снимок, `changed_by`, `changed_at`, `reason`; retention 50 на узел |
| `node_id_aliases` | `old_id` | алиасы старых ID узлов после переименования; цепочки разрешаются, актуальный узел приоритетнее алиаса |
| `progress` | `user_id` | снимок прогресса в `payload_json`, `updated_at`; `resetAt` хранится внутри payload |
| `logs` | `id` | структурированный журнал: `ts`, `level`, `module`, `message`, `context_json`, `error_json` |
| `users` | `id` | пользователи: `login`, `login_norm UNIQUE`, `password_hash`, `role`, `blocked_at`, `deleted_at`, `admin_alias`, `admin_note`, `claimed_at` |
| `sessions` | `id` | серверные сессии: `token_hash UNIQUE` (SHA-256), `expires_at`, `last_seen_at`, `remember`, `revoked_at`; сам токен только в cookie |
| `quiz_attempts` | `id` | попытки квизов: `user_id`, `node_id`, `score 0..100`, `passed`, `created_at` |
| `activity_days` | `(user_id, day)` | активность по дням: `xp_gained`, `nodes_completed`; `PUT /api/progress` накапливает инкрементально (`addActivityDay`), отметка дня (`upsertActivityDay`) не перетирает накопленные значения |

Перед миграцией файловой БД старше v5 создаётся копия в `data/backups/app-v<версия>-*.db`; `:memory:` копию не делает.

### 4.2. Форматы полей

| Поле | Формат и ограничение |
|---|---|
| идентификаторы | 1–64 символа, латиница, цифры, дефис, подчёркивание |
| `title` узла / ветви | до 300 / 200 символов |
| `contentMd` | до 200000 символов |
| `practiceMd`, `resourcesMd` | до 100000 символов |
| `quiz` | массив до 20 вопросов; до 12 вариантов или пунктов; `explanation` до 2000 |
| `notes` в прогрессе | до 20000 символов на узел |
| `completedNodes`, `spentSkillPoints` | до 5000 элементов |
| `seenAchievements` | до 1000 элементов |
| `login` | NFC, trim, 3..32 символа, буквы/цифры/`_.-` |
| `password` | 8..128 символов, пробелы значимы, хранится только scrypt-хэш |
| `lastVisit`, `updated_at`, `exportedAt`, `resetAt` | машинная ISO-строка (человеку показывает UI как `ДД.ММ.ГГГГ`) |

## 5. API

### 5.1. Общие правила

### Факт 4. Транспорт, даты и ошибки
<!-- @единица id=факт-4 вид=факт -->

База пути — `/api`, тела — JSON UTF-8. Каждый ответ содержит заголовок `x-request-id` (UUID запроса), ошибки — конверт `error: {code, message, details?}`. Без сессии (cookie `st_session`) и без валидного `X-Admin-Token` все `/api/*` отвечают 401, кроме `GET/HEAD /api/health`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`.

Коды ошибок: `validation_error` (например, self-block/self-delete или несовпадение `confirmLogin` в админке пользователей), `bad_path` (400 на путь с `..` в статике), `validation_failed`, `unauthorized`, `invalid_credentials`, `forbidden`, `user_blocked`, `csrf_required`, `origin_forbidden`, `not_found`, `login_taken`, `already_claimed`, `node_in_use`, `rate_limited`, `internal_error`, а также админские `conflict`, `id_mismatch`, `duplicate_id`, `broken_branch`, `broken_requires`, `broken_achievement`, `cycle`, `publish_incomplete`, `branch_not_empty`, `VERSION_CONFLICT`. Тело запроса ограничено 1 МБ, импорт — 10 МБ.

Лимиты частоты: `login` 10/мин, `register` 5/час, `claim` 10/мин, `quiz-attempts` 60/мин, `me`/`activity` 120/мин, `progress` 60/мин, `search` 120/мин; все `/api/admin/*` — 60/мин на IP плюс отдельные 10/мин для reorder/import и 60/мин для validate/logs. За reverse proxy укажите `TRUST_PROXY`, иначе лимиты считаются по IP прокси.

Безопасность: cookie сессии `HttpOnly`, `SameSite=Lax`, `Secure` при `COOKIE_SECURE=1`; для не-GET запросов с cookie обязательны `X-Requested-With: fetch` и разрешённый `Origin` (кроме валидного `X-Admin-Token`); пароли — scrypt (N=16384, r=8, p=1, соль 16 байт) с выравниванием времени для несуществующего логина; `X-Admin-Token` сравнивается через SHA-256 + `timingSafeEqual`. Ответы дополнительно получают `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.

### 5.2. Публичные и пользовательские маршруты

### Факт 5. Дерево, узел и поиск
<!-- @единица id=факт-5 вид=факт -->

- `GET /api/health` — публично; `ok`, `name`, `version`, `uptimeSec`, `db.driver`, `counts`.
- `GET /api/tree` — ветви `published`/`soon`, узлы только опубликованных ветвей (`published`/`soon`), без markdown и квизов; скрытые бейджи исключены; ответ `{branches, nodes, achievements, version, quizPassThreshold}`.
- `GET /api/tree/full` — только админ; все статусы и полное содержимое.
- `GET /api/node/:id` — полное содержимое узла; старый ID разрешается через алиасы; `ETag` привязан к `version`; скрытый узел без админа — 404.
- `GET /api/search?q=&limit=` — от 2 символов, до 50 результатов; ищет по заголовку, описанию, контенту, практике, ресурсам и `quiz_json` только среди `published`-узлов опубликованных ветвей; разметка markdown упрощённо снимается; результат `{id, title, branchId, status, snippet}`.
- `POST /api/auth/register`, `POST /api/auth/login` — принимают `{login, password, remember?}`, выдают cookie сессии и `{user}`; `register` — 201, дубль логина — 409 `login_taken`; ошибки входа — 401 `invalid_credentials`, заблокированный с верным паролем — 403 `user_blocked`.
- `POST /api/auth/logout` — идемпотентно отзывает текущую сессию и очищает cookie (204); `POST /api/auth/logout-all` — отзывает все сессии пользователя (204); `GET /api/auth/me` — текущий `{user}` или 401.
- `POST /api/auth/claim` — одноразовый перенос локального прогресса и визитов (`{progress, visits}`); мерж union/max, серверные заметки и чек-листы приоритетнее; повтор — 409 `already_claimed`; визиты валидируются по календарю и не дальше завтрашнего дня UTC.
- `GET /api/progress` / `PUT /api/progress` — прогресс только текущего пользователя (`?userId=` игнорируется); тело и ответ — плоский `ProgressPayload`.
- `POST /api/quiz-attempts` / `GET /api/quiz-attempts?limit=` — попытка по опубликованному узлу опубликованной ветви (`{nodeId, score}`), ответ 201 `{id, bestScore, passed}`; список `{attempts}` без `userId` (limit по умолчанию 50, максимум 200). Клиент записывает и успешные, и провальные попытки. Попытка пишет только отметку дня в `activity_days` (без XP); `passed` определяется порогом `QUIZ_PASS_THRESHOLD`.
- `POST /api/activity` — отметка дня активности (`{day}`), валидно не в будущем и не старше 180 дней; 204; пишет только отметку дня без XP.
- `GET /api/me/stats` — `UserStats`: XP/уровень по публичным узлам (`computeXp`/`computeLevel`), `completedCount`, `nodesTotal`, `attemptsCount`, `passedQuizCount` (число уникальных узлов с пройденной попыткой — `COUNT(DISTINCT node_id)` по строкам с `passed = 1`; повторные сдачи и провалы счётчик не увеличивают), `averageScore` (округлён до 2 знаков; `null` без попыток), `bestScores` из `quiz_attempts`, `activeDays`, `lastActivityDay`, `activity[{day, xpGained, nodesCompleted}]`, `registeredAt`, `lastLoginAt`.

### 5.3. Прогресс

### Факт 6. Формат квиза
<!-- @единица id=факт-6 вид=факт -->

Квиз — массив вопросов: `id`, `type`, `q`, `options`/`items`, `answer` (индекс или массив индексов), `hint`, `explanation`. Порог сдачи приходит из конфигурации в `/api/tree`; лучший балл хранится в `progress.quizPassed[nodeId]`, источник статистики попыток — таблица `quiz_attempts`. `explanation` ограничен `QUIZ_EXPLANATION_MAX` (2000 символов); превышение отклоняется схемой, а в существующих данных валидатор помечает его предупреждением `quiz_explanation_too_long` (на `ok` не влияет).

### Факт 7. Payload и слияние
<!-- @единица id=факт-7 вид=факт -->

`ProgressPayload` содержит `completedNodes`, `practiceChecklists`, `notes`, `spentSkillPoints`, `quizPassed`, `seenAchievements`, `lastVisit`, `formulaVersion`, `revision`, `resetAt`. Неизвестные поля отклоняются строгой схемой. Правила слияния:

| Ключ | Правило |
|---|---|
| `completedNodes`, `spentSkillPoints`, `seenAchievements` | объединение без дублей |
| `practiceChecklists` | массив из запроса заменяет сохранённый для узла (снятая галочка сохраняется) |
| `notes` | пустая строка удаляет заметку, иначе значение заменяется |
| `quizPassed` | максимум из сохранённого и нового балла |
| `lastVisit`, `formulaVersion` | более позднее время и большая версия |
| `revision` | максимум; замена заметок/чек-листов только если `revision` присутствует и больше серверного |
| `resetAt` | метка серверного сброса прогресса: снимок со старой меткой не применяется и не воскрешает данные после сброса |

Идентификаторы узлов в прогрессе пересчитываются по алиасам только для устаревших ID: актуальный узел всегда приоритетнее алиаса. При reorder новые ID не пересекаются с текущими узлами и старыми ID из алиасов, поэтому преобразование однозначно.

Активность по дням (`activity_days`: `xp_gained`, `nodes_completed`) накапливается в `PUT /api/progress` в одной транзакции с `saveProgress` (чтение, проверка `resetAt`, мерж, запись прогресса и `addActivityDay`); падение записи активности откатывает сохранение прогресса. Приращения считаются только за реально новые `completedNodes` (разница `merged` и текущего снимка): `xpGained` — сумма `Math.max(0, xp)` по `listPublicNodes()` (неизвестный или непубличный узел даёт 0 XP, но учитывается в `nodesCompleted`), `nodesCompleted` — число новых ID. Повторный PUT с тем же снимком даёт нулевые приращения и не задваивает счётчики; stale-снимок после сброса (`resetAt`) игнорируется и активность не пишет. `POST /api/quiz-attempts` и `POST /api/activity` только отмечают день без XP. XP и уровень по-прежнему выводятся только из `completedNodes` (по публичным узлам), `activity_days` на них не влияет.

### 5.4. Админ-маршруты

### Факт 8. Состав админ-API
<!-- @единица id=факт-8 вид=факт -->

Доступ — `X-Admin-Token` или сессия с ролью `admin`; роль из API не выдаётся, повышение только CLI `npm run admin:promote --workspace server -- --login <логин>`. В UI `AdminShell` открывается по admin-сессии (cookie) или по токену из `sessionStorage`, иначе показывает TokenGate (`.admin-shell`, фон `AdminBackdrop`).

- Ветви: `GET/POST /api/admin/branches`, `PUT/DELETE /api/admin/branches/:id`; удаление непустой ветви запрещено (`branch_not_empty`).
- Узлы: `GET /api/admin/nodes?q=` (включая черновики), `POST /api/admin/nodes`, `PUT /api/admin/nodes/:id`, `PATCH /api/admin/nodes/:id` (оптимистичная блокировка по `version`, 409 `VERSION_CONFLICT`), `POST /api/admin/nodes/batch-text` (до 50 узлов, одна транзакция, `dryRun`), `DELETE /api/admin/nodes/:id` (409 `node_in_use`, если узел требуется другим), `POST /api/admin/nodes/reorder`.
- Reorder: `{branchId, orderedIds, renameIds?, dryRun?}`; при `renameIds` новые ID выделяются с учётом занятых ID и алиасов (при конфликте получают суффикс `-2`, `-3`…), версия и ревизия `reorder` пишутся, история переносится на новый ID, прогресс и ссылки переписываются; `idMap` содержит только изменённые ID.
- История: `GET /api/admin/nodes/:id/revisions`, `POST /api/admin/nodes/:id/revisions/:version/restore` (проверяет `version`, публикацию и ссылки снимка; создаёт новую ревизию `restore`).
- Достижения: `GET/POST /api/admin/achievements`, `PUT/DELETE /api/admin/achievements/:id`.
- Валидация: `POST /api/admin/validate` — отчёт `{ok, counts, issues, checkedAt}`; `ok = errors === 0`. Ошибки (`duplicate_id`, `broken_branch`, `invalid_tier`, `invalid_xp`, `self_require`, `broken_requires`, `cycle`, `position_collision`) блокируют импорт; предупреждения информативны и на `ok` не влияют, в том числе `published_under_nonpublished_branch` и `quiz_explanation_too_long`.
- Экспорт/импорт: `GET /api/admin/export`, `POST /api/admin/import` (`merge`/`replace`, одна транзакция; `replace` чистит алиасы; проверка публикации и графа).
- Прогресс: `GET /api/admin/progress`, `POST /api/admin/progress/reset` (`{userId?}`; чистит прогресс, попытки и активность, ставит `resetAt`).
- Логи: `GET /api/admin/logs?level=&module=&limit=`.
- Пользователи: `GET /api/admin/users` (поиск по логину и `admin_alias` без учёта регистра, включая кириллицу; сортировки `login/createdAt/lastLoginAt/xp/completedCount`; статусы `active/blocked/deleted/all`; пагинация `page`, `limit` до 100, по умолчанию 50), `GET /api/admin/users/:id` (возвращает `{user, stats, progress, attempts, activity}`, где `stats` — тот же `UserStats`, включая `passedQuizCount`), `PATCH /api/admin/users/:id` (`adminAlias`, `adminNote`), `POST /api/admin/users/:id/block|unblock|restore|reset-progress|revoke-sessions`, `DELETE /api/admin/users/:id` (мягкое удаление с подтверждением `confirmLogin`). Себя заблокировать/удалить по сессии нельзя. `reset-progress` очищает прогресс, попытки и активность, сохраняет `claimed_at` и пишет пустой прогресс с `resetAt`.

В админке раздел `/admin/users` (алиас `/admin/progress`) — адаптивный master-detail («Пользователи») со списком и карточкой выбранного пользователя; `/admin/texts` — массовая правка `title`/`summary`/`contentMd` через `POST /api/admin/nodes/batch-text`.

### 5.5. CLI и скрипты

- `npm run seed --workspace server` — применяет сид из `seed-snapshot.json`/`seed-snapshot.ts`, если в БД нет ветвей (идемпотентно, вторая попытка `seeded: false`); `-- --quiz-only [--apply]` — dry-run/применение синхронизации `quiz_json` опубликованных узлов со снимком (обновляет `version`, `updated_at` и ревизию через `patchNode`; повторный apply меняет 0 строк); `--help` — справка.
- `npm run admin:promote --workspace server -- --login <логин>` — идемпотентно повышает пользователя до `admin`.
- `node server/scripts/batch-patch.mjs` — пакетная правка текстов через HTTP API (dry-run по умолчанию, `--apply` с подтверждением, лимит 50, без прямого доступа к БД).
- `node server/scripts/migrate-quiz-explanation.mjs [--db <path>] [--apply]` — мягкая миграция `explanation: ''`; dry-run read-only, `--apply` требует копию БД и не трогает `data/app.db`, при наличии колонок обновляет `version` и `updated_at`.

## 6. Прогресс, XP и ограничения клиента

### 6.1. Уровни

```ts
xpForLevel(n)      = Math.round(100 * Math.pow(n, 1.5));
totalXpForLevel(l) = сумма xpForLevel(1 … l-1);
computeLevel(xp)   = наибольший level, для которого totalXpForLevel(level) <= xp;
```

| Уровень | Нужно XP всего | Прирост до следующего |
|---|---|---|
| 1 | 0 | 100 |
| 2 | 100 | 283 |
| 3 | 383 | 520 |
| 4 | 903 | 800 |
| 5 | 1703 | 1118 |

### Факт 9. Полоса уровня и отложенная запись
<!-- @единица id=факт-9 вид=факт -->

Полоса прогресса уровня считается через `levelProgress(xp)` на базе `totalXpForLevel`. Неизвестные идентификаторы в `completedNodes` не добавляют XP, но остаются в прогрессе. Ответы чек-листа практики сохраняются со снятыми галочками: массив заменяется целиком при более свежем `revision`. Каждое локальное изменение сразу повышает `revision` и пишет pending по пользователю; сервер применяет замену заметок/чек-листов только при `revision > server.revision`. При ошибке сохранения снимок повторяется при следующей гидрации; при смене аккаунта кэш React Query очищается, а `signOut` сбрасывает in-memory прогресс. Профиль показывает `passedQuizCount` из `/api/me/stats` (fallback — локальный `quizPassed`), а heatmap активности — серверные дни из `activity` (fallback — локальные визиты).

### 6.2. Доступность и достижения

Узел доступен, если он опубликован, его ветвь опубликована, уровень не ниже `requiredLevel` и все `requires` изучены. Очки навыков в доступность не входят.

### Факт 10. Достижения и бэкап
<!-- @единица id=факт-10 вид=факт -->

Админка поддерживает CRUD бейджей с `conditionJson`, но движок условий в текущей реализации не исполняет правила: профиль показывает фиксированный набор достижений (`deriveBadges` в `shared`, клиентская обёртка `deriveAchievements`) с фиксированными ID. Условия из базы инертны (этап 3). Ручной экспорт JSON в разделе «Данные» — штатный способ бэкапа дерева; автоматического бэкапа файла БД по расписанию нет; перед миграцией схемы сервер делает разовую копию.

## 7. Правки F-01…F-14n и последующие исправления

### Факт 11. Состав правок, слитых в main
<!-- @единица id=факт-11 вид=факт -->

Все правки F-01…F-14n вошли в `main` 06.12.2026 коммитом `99ccfcb` (PR #1). Отдельного коммита F-11 нет.

| Правка | Что изменено | Где проверять |
|---|---|---|
| F-01 | Полоса уровня и следующий порог через `totalXpForLevel` | `web/src/lib/progression.ts` |
| F-02 | Снятые галочки практики сохраняются | `server/src/routes/progress.ts` |
| F-03 | Отложенная запись прогресса повторяется при гидрации | `web/src/store/useAppStore.ts` |
| F-04 | Опубликованные узлы скрыты под неопубликованными ветвями | `server/src/routes/{tree,node,search}.ts`, `validate.ts` |
| F-05 | Локальный сервер слушает loopback | `server/src/config.ts`, `docker-compose.yml` |
| F-06 | Ветвь продукта достижима с уровня 3 | `server/src/seed-snapshot.json`, `server/src/seed.ts` (ранее `server/src/seed-data.ts`, @deprecated) |
| F-07 | Импорт `replace` очищает алиасы ID | `server/src/routes/admin.ts` |
| F-08 | Лимит частоты на всех админ-маршрутах | `server/src/routes/admin.ts` |
| F-09 | Публикация без теории или квиза запрещена | `server/src/routes/admin.ts` |
| F-10 | При 404 публичного узла админ берёт материал из полного дерева | `web/src/lib/api.ts` |
| F-12 | Удаление мёртвого кода | `web/src/admin/*`, `web/src/lib/api.ts`, `web/src/store/useAppStore.ts` |
| F-13 | Документация приведена к фактической реализации | `README.md`, `docs/*.md` |
| F-14a | Лимиты админ-маршрутов и защита публикации через PUT | `server/src/routes/admin.ts` |
| F-14b-l | CSP, запуск контейнера под uid 1000, актуализация | `web/index.html`, `Dockerfile`, `server/src/app.ts` |
| F-14m | Зеркало прогресса из серверного merged-ответа | `web/src/store/useAppStore.ts` |
| F-14n | Набор Vitest и GitHub Actions CI | `.github/workflows/ci.yml`, `*/test/*` |

Последовавшие коммиты того же PR: `725b2d2` (pending-save и защита stale replay), `113c880` (publish guard в импорте, 429 `rate_limited` и `Retry-After`), `f755b84` (документация), `4be08e7` (dev-преамбула CSP), `b9a3c08` (монотонный `revision`), `cfed07c` (контракт `revision`), `bb50b58` (клиент без `revision` не заменяет заметки/чек-листы).

Волна авторизации: `94ff64d` (схема v5, пользователи, контракты), `8a61b1f` (пароли, cookie-сессии, CSRF, лимиты), `ab96c54` (админка пользователей и CLI promote), `17081e8` (auth API, сессии, персональный прогресс), `d2838d2` (вход/регистрация/профиль в клиенте), `ea57f82` (UI пользователей), `253dbd5` (приёмка и документация), `77b2f6e` (мелочи ревью авторизации).

Исправления ревью 15.12.2026: reorder выдаёт свежие ID и пишет `version`/ревизии без порчи прогресса; restore/delete проверяют инварианты; `npm run seed` работает; admin-401 не разлогинивает сессию; кэш запросов очищается при смене аккаунта; клиент записывает и провальные попытки; поиск по `admin_alias` работает с кириллицей; `soon` исключён из поиска; добавлены `TRUST_PROXY`, `x-request-id` и security-заголовки; `resetAt` защищает от воскрешения сброшенного прогресса; обновлены документация и CI.

Коммиты 15.12.2026 после `77b2f6e`: `80b7433` (дефекты глубокого ревью), `5125306` (находки UI-ревью), `6d567c7` (сид из проверенного снимка живой БД, портал авторизации «Врата Меридиана»).

Состояние на 16.12.2026: база `093772a` (UX раздела пользователей, типографика админки) и исправления 16.12.2026: `passedQuizCount` в `UserStats`, `/api/me/stats` и stats карточки `/api/admin/users/:id`; накопление `activity_days` в одной транзакции `PUT /api/progress` только за новые `completedNodes` (неизвестный/непубличный узел — 0 XP, но учитывается в `nodesCompleted`; повторный PUT не задваивает; stale-after-reset не пишет); `POST /api/quiz-attempts` и `POST /api/activity` только отмечают день без XP; `seed-snapshot.json` синхронизирован с живой БД (12 ветвей, 170 `published`-узлов, 8 достижений, 868 вопросов; иконка ветви `product` — `📦`, `BranchIcon` поддерживает эмодзи и Lucide); добавлен `.env.example`, `docker-compose.yml` пробрасывает `TRUST_PROXY` и `QUIZ_PASS_THRESHOLD`; UI: `ErrorBoundary`, `ToastHost`, `web/src/lib/color.ts`, `web/src/lib/adminToken.ts`, адаптивный master-detail «Пользователей», раздел `/admin/texts`; тесты — 362 в 53 файлах.

## 8. Логирование

### 8.1. Конфигурация

Логирование — pino; уровень из `LOG_LEVEL`. Метка времени в логе — `ДД.ММ.ГГГГ ЧЧ:ММ:СС` (локальное время), уровни `trace..fatal`. Записи идут в stdout и в таблицу `logs` (`GET /api/admin/logs`). Секреты и токены маскируются redaction-путями (`authorization`, `cookie`, `x-admin-token`, `adminToken`, `token`, `password`, `secret`).

### 8.2. Границы

Каждый API-ответ получает `x-request-id`; отказы авторизации, CSRF, лимиты и ошибки логируются с `requestId` без секретов, паролей, содержимого заметок и прогресса. Ошибки пишутся с типом, сообщением и стеком.

## 9. Риски

### Риск 1. Стоимость раскладки при росте числа ветвей
<!-- @единица id=риск-1 вид=риск приоритет=высокий триггер="рост числа ветвей сверх дюжины" -->

Итеративное отталкивание и перерисовка связей могут увеличить время первого рендера; меры — фиксированные углы и скрытие связей вместе с узлами.

### Риск 2. Безопасность markdown
<!-- @единица id=риск-2 вид=риск приоритет=высокий триггер="первый рендер пользовательского markdown" -->

Единственный рендерер `Markdown.tsx` использует `rehype-sanitize` и `skipHtml`, ссылки ограничены http/https/mailto; `verify:sanitize` проверяет контракт и запускается в CI.

### Риск 3. Утечка админ-токена
<!-- @единица id=риск-3 вид=риск приоритет=высокий триггер="появление админ-экрана в браузере" -->

Токен хранится только в `sessionStorage` вкладки, передаётся заголовком, сравнивается timing-safe, в логи не попадает; при 401 по токену стирается, пользовательская сессия при этом сохраняется. Альтернатива для администратора — cookie-сессия с ролью `admin` (HttpOnly); в этом случае токен в браузере не нужен.

### Риск 4. Нативная сборка better-sqlite3
<!-- @единица id=риск-4 вид=риск приоритет=высокий триггер="установка на чистой машине или сборка образа" -->

При отсутствии предсобранного бинарника нужен toolchain; меры — фиксация версии в lockfile и builder-стадия образа.

### Риск 5. Клиент — источник истины прогресса
<!-- @единица id=риск-5 вид=риск приоритет=обычный триггер="выход приложения за пределы localhost" -->

XP, уровень и отправляемые баллы считает клиент; попытки принимаются только для опубликованных узлов, но балл не пересчитывается сервером. Для внешнего доступа нужна серверная проверка квизов.

### Риск 6. Один файл базы без автоматического бэкапа
<!-- @единица id=риск-6 вид=риск приоритет=обычный триггер="удаление или повреждение файла базы" -->

Мера — ручной экспорт JSON перед массовыми изменениями и копия перед миграцией схемы; автоматическое резервное копирование — отдельный трек. При работающем Docker-контейнере не открывать и не писать `data/app.db` с Windows-хоста (SQLite WAL через bind mount повреждается).

### Риск 7. Reverse proxy и лимиты по IP
<!-- @единица id=риск-7 вид=риск приоритет=обычный триггер="публикация за reverse proxy" -->

При `TRUST_PROXY=false` все клиенты за прокси делят IP прокси; для внешнего доступа настройте `TRUST_PROXY` на адрес/подсеть прокси и `COOKIE_SECURE=1`.

## 10. Открытые вопросы

### Вопрос 1. Фреймворк HTTP-сервера
<!-- @единица id=вопрос-1 вид=вопрос ответственный=владелец -->

Фактически выбран Fastify; вопрос снят фактом реализации.

### Вопрос 2. Семантика очков навыков
<!-- @единица id=вопрос-2 вид=вопрос ответственный=владелец -->

Действует допущение: очки навыков резервируются под пассивки и не открывают контент.

### Вопрос 3. Разрешённый список зависимостей
<!-- @единица id=вопрос-3 вид=вопрос ответственный=владелец -->

В используемом списке разрешённых библиотек отсутствуют некоторые уже применённые зависимости; нужно решение владельца.

### Вопрос 4. Конвейер наполнения контентом
<!-- @единица id=вопрос-4 вид=вопрос ответственный=владелец -->

Часть контента приходит сидом, часть заполняется в админке; для массового наполнения выбрать между файлами в репозитории и ручным вводом.

## 11. Критерии приёмки и изменение документа

### 11.1. Критерии фактического поведения

- КОГДА запрашивается `/api/health`, ответ содержит `x-request-id`, счётчики, драйвер и время работы.
- КОГДА узел принадлежит неопубликованной ветви, публичные дерево, узел и поиск его не показывают; `soon`-узел не отдаёт контент в поиске.
- КОГДА публикуется узел без теории или квиза, сервер отвечает 400 `publish_incomplete` (CRUD и импорт).
- КОГДА выполняется reorder с `renameIds`, новые ID не пересекаются с текущими и алиасами, версии и ревизии растут, прогресс/ссылки/история переносятся однозначно, `idMap` содержит только изменённые ID.
- КОГДА откатывается ревизия с битой публикацией/ссылками или удаляется требуемый узел, сервер отвечает 400/409 и данные не меняются.
- КОГДА пользователь снимает галочку практики, повторное чтение возвращает её снятой при более свежем `revision`.
- КОГДА админ сбрасывает прогресс, прогресс/попытки/активность очищаются, ставится `resetAt`, а старый клиент со снимком до сброса не воскрешает данные.
- КОГДА пользователь входит под другим аккаунтом в той же вкладке, кэш предыдущего аккаунта очищается; неверный админ-токен не разлогинивает пользовательскую сессию.
- КОГДА проверяется квиз, попытка (успех или провал) записывается в `quiz_attempts`, кроме скрытых узлов; повторная сдача или провал не увеличивают `passedQuizCount`, уникальный узел с `passed = 1` считается один раз (в `/api/me/stats` и stats карточки `/api/admin/users/:id`).
- КОГДА `PUT /api/progress` добавляет новые `completedNodes`, `activity_days` за сегодня пополняется только за них в одной транзакции с `saveProgress`: `xpGained` — сумма `Math.max(0, xp)` по публичным узлам (неизвестный/непубличный узел даёт 0 XP, но учитывается в `nodesCompleted`), повторный PUT не задваивает счётчики, stale-снимок после `resetAt` активность не пишет, ошибка `addActivityDay` откатывает прогресс. `POST /api/quiz-attempts` и `POST /api/activity` пишут только отметку дня без XP; XP и уровень считаются только по `completedNodes`.
- КОГДА администратор открывает `/admin`, `AdminShell` пускает по admin-сессии или токену из `sessionStorage`, иначе показывает TokenGate; `/admin/texts` доступен как раздел админки.
- КОГДА запрос к админ-маршруту превышает лимит, ответ — 429 `rate_limited` с `Retry-After`.
- КОГДА `npm run seed --workspace server` запускается на пустой БД, дерево наполняется из `seed-snapshot.json`; повторный запуск — `seeded: false`.

### 11.2. Порядок изменения

Любое расхождение с этим документом фиксируется новой версией с датой и причиной. Принятые решения владельца не переписываются: меняется статус на замещённый или устаревший со ссылкой.
