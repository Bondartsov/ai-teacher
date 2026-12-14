-- Схема Skill Tree, версия 5.
-- Идемпотентна: применяется при каждом старте, данные не теряет.
-- Миграции старых БД (sort_order, version) выполняет db.ts до применения схемы.
-- Даты хранятся в ISO (машинный формат), UI показывает ДД.ММ.ГГГГ.
-- v5 (ADR-001): пользователи, серверные сессии, попытки квизов и активность.
-- Все таблицы создаются через IF NOT EXISTS: данные v4 не перестраиваются.

CREATE TABLE IF NOT EXISTS achievements (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  description    TEXT,
  icon           TEXT,
  condition_json TEXT NOT NULL DEFAULT '{}',
  hidden         INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS branches (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  icon           TEXT,
  color          TEXT,
  description    TEXT,
  position_x     REAL NOT NULL DEFAULT 0,
  position_y     REAL NOT NULL DEFAULT 0,
  required_level INTEGER NOT NULL DEFAULT 1 CHECK (required_level >= 1),
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'soon')),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  id             TEXT PRIMARY KEY,
  branch_id      TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  summary        TEXT,
  content_md     TEXT NOT NULL DEFAULT '',
  practice_md    TEXT NOT NULL DEFAULT '',
  resources_md   TEXT NOT NULL DEFAULT '',
  tier           INTEGER NOT NULL DEFAULT 1 CHECK (tier >= 1),
  xp             INTEGER NOT NULL DEFAULT 10 CHECK (xp > 0),
  requires_json  TEXT NOT NULL DEFAULT '[]',
  required_level INTEGER NOT NULL DEFAULT 1 CHECK (required_level >= 1),
  position_x     REAL NOT NULL DEFAULT 0,
  position_y     REAL NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'soon')),
  achievement_id TEXT REFERENCES achievements(id) ON DELETE SET NULL,
  quiz_json      TEXT NOT NULL DEFAULT '[]',
  sort_order     INTEGER NOT NULL DEFAULT 0,
  version        INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_nodes_branch ON nodes(branch_id);
CREATE INDEX IF NOT EXISTS idx_nodes_branch_sort ON nodes(branch_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_nodes_status ON nodes(status);

-- История правок узлов (T6.1): полный снимок после каждой успешной мутации.
-- CREATE TABLE IF NOT EXISTS — идемпотентная миграция при старте: старые БД
-- получают таблицу без потери данных. Retention (50 на узел) держит db.ts.
CREATE TABLE IF NOT EXISTS node_revisions (
  node_id       TEXT NOT NULL,
  version       INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  changed_by    TEXT NOT NULL,
  changed_at    TEXT NOT NULL,
  reason        TEXT,
  PRIMARY KEY(node_id, version)
);

CREATE INDEX IF NOT EXISTS idx_node_revisions_node ON node_revisions(node_id, version DESC);

-- Алиасы старых ID узлов: позволяют дочитать stale-прогресс и ссылки после
-- автопереименования узлов в админке. Цепочки алиасов разрешаются рекурсивно.
CREATE TABLE IF NOT EXISTS node_id_aliases (
  old_id     TEXT PRIMARY KEY,
  new_id     TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS progress (
  user_id      TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Журнал структурированных логов (стандарт logging-standard: хранение в БД).
CREATE TABLE IF NOT EXISTS logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ts           TEXT NOT NULL,
  level        TEXT NOT NULL,
  module       TEXT NOT NULL,
  message      TEXT NOT NULL,
  context_json TEXT,
  error_json   TEXT
);

CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts);
CREATE INDEX IF NOT EXISTS idx_logs_level ON logs(level);
CREATE INDEX IF NOT EXISTS idx_logs_module ON logs(module);

-- Пользователи (ADR-001): свободная регистрация, вход обязателен, soft delete.
-- login_norm — нормализованный (нижний регистр) логин для UNIQUE-проверки;
-- пароль хранится только хэшем, admin_alias/admin_note — поля админки.
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  login         TEXT NOT NULL,
  login_norm    TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at    TEXT NOT NULL,
  last_login_at TEXT,
  blocked_at    TEXT,
  deleted_at    TEXT,
  admin_alias   TEXT,
  admin_note    TEXT,
  claimed_at    TEXT
);

-- Серверные сессии: в БД только хэш токена, сам токен — в cookie клиента.
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT,
  remember     INTEGER NOT NULL DEFAULT 0 CHECK (remember IN (0, 1)),
  user_agent   TEXT,
  ip           TEXT,
  revoked_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Попытки квизов: статистика и средний балл считаются на сервере.
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  node_id    TEXT NOT NULL,
  score      INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  passed     INTEGER NOT NULL CHECK (passed IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_created ON quiz_attempts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_node ON quiz_attempts(user_id, node_id);

-- Активность по дням: одна строка на пользователя и день (идемпотентный upsert).
CREATE TABLE IF NOT EXISTS activity_days (
  user_id         TEXT NOT NULL,
  day             TEXT NOT NULL,
  xp_gained       INTEGER NOT NULL DEFAULT 0,
  nodes_completed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
