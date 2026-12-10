#!/usr/bin/env node
/**
 * Пакетная правка текстов узлов через серверный API (T8.1).
 *
 * Принципы:
 * - скрипт НЕ открывает файлы БД и не делает прямых WRITE: единственный путь —
 *   POST /api/admin/nodes/batch-text, где работают те же zod-схема, проверки
 *   ссылок/статусов, транзакция, версии и ревизии, что и в админке;
 * - по умолчанию DRY-RUN: сервер проверяет пачку и возвращает превью, ничего
 *   не записывая; запись — только `--apply` + подтверждение (`--yes` или TTY);
 * - лимит 50 операций (Q9) проверяется и здесь, и сервером;
 * - файл `data/app.db` и любые флаги БД запрещены: CLI работает только по HTTP.
 *
 * Справка: `node server/scripts/batch-patch.mjs --help`.
 */

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const MAX_OPERATIONS = 50; // Q9: единый лимит с batch-text.
const DEFAULT_URL = 'http://127.0.0.1:3000';
const HELP = `batch-patch — пакетная правка текстов узлов через серверный API.

Использование:
  node server/scripts/batch-patch.mjs [--file <ops.json>] [--dry-run | --apply [--yes]]
                                      [--url <http://host:port>] [--help]

Вход (JSON):
  { "items": [ { "id": "node-id", "version": 3, "fields": { "title": "…" } } ] }
  либо просто массив таких объектов. Поля те же, что у batch-text: title,
  summary, contentMd, practiceMd, resourcesMd, quiz. Поля и их лимиты
  проверяет сервер (общая zod-схема), CLI дублирует только структуру и лимит 50.

Режимы:
  --dry-run   по умолчанию: сервер проверяет пачку и печатает превью, БД не меняется.
  --apply     запись одной транзакцией через POST /api/admin/nodes/batch-text.
              Требует подтверждения: интерактивно (TTY) или флагом --yes.

Прочее:
  --file      путь к JSON; без флага JSON читается из STDIN (не из TTY).
  --url       адрес сервера; по умолчанию $SKILL_TREE_URL или ${DEFAULT_URL}.

Окружение:
  SKILL_TREE_URL  адрес сервера (альтернатива --url)
  ADMIN_TOKEN     админ-токен сервера (обязателен; в аргументах не принимается)

Безопасность: скрипт не работает с файлами БД напрямую; флаги --db, --database,
--sqlite, --db-path отвергаются. Запись в data/app.db возможна только сервером.
`;

class CliError extends Error {}

function fail(message) {
  throw new CliError(message);
}

function parseArgs(argv) {
  const args = { file: null, url: null, apply: false, yes: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--apply') {
      args.apply = true;
    } else if (arg === '--dry-run') {
      args.apply = false;
    } else if (arg === '--yes') {
      args.yes = true;
    } else if (arg === '--file') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) fail('--file требует путь к JSON');
      args.file = value;
      index += 1;
    } else if (arg.startsWith('--file=')) {
      const value = arg.slice('--file='.length);
      if (!value) fail('--file требует путь к JSON');
      args.file = value;
    } else if (arg === '--url') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) fail('--url требует адрес сервера');
      args.url = value;
      index += 1;
    } else if (arg.startsWith('--url=')) {
      const value = arg.slice('--url='.length);
      if (!value) fail('--url требует адрес сервера');
      args.url = value;
    } else if (['--db', '--database', '--sqlite', '--db-path'].includes(arg) || arg.startsWith('--db=')) {
      fail(
        'CLI не работает с файлами БД напрямую: --apply идёт через серверный путь batch-text. Флаги БД запрещены.',
      );
    } else {
      fail(`неизвестный аргумент: ${arg}. Справка: --help`);
    }
  }
  return args;
}

function readInput(file) {
  if (file) return readFileSync(file, 'utf8');
  if (process.stdin.isTTY) {
    fail('передайте --file <path> или JSON через STDIN');
  }
  return readFileSync(0, 'utf8');
}

/** Структурная проверка входа; правила полей остаются на сервере (одна zod-схема). */
function parseOperations(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail(`вход не является JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.items)
      ? parsed.items
      : null;
  if (!items) fail('ожидается массив операций или объект {"items": [...]}');
  if (items.length === 0) fail('пачка пуста');
  if (items.length > MAX_OPERATIONS) {
    fail(`слишком много операций: ${items.length} > ${MAX_OPERATIONS} (Q9)`);
  }
  items.forEach((item, index) => {
    const label = `операция #${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fail(`${label}: ожидается объект {id, version, fields}`);
    }
    if (typeof item.id !== 'string' || item.id.trim() === '') {
      fail(`${label}: id должен быть непустой строкой`);
    }
    if (!Number.isInteger(item.version) || item.version < 1) {
      fail(`${label}: version должна быть целым числом ≥ 1`);
    }
    if (!item.fields || typeof item.fields !== 'object' || Array.isArray(item.fields)) {
      fail(`${label}: fields должен быть объектом`);
    }
    if (Object.keys(item.fields).length === 0) {
      fail(`${label}: fields пуст`);
    }
  });
  return items;
}

function resolveUrl(args) {
  const raw = args.url ?? process.env.SKILL_TREE_URL ?? DEFAULT_URL;
  const url = raw.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) {
    fail(`--url/SKILL_TREE_URL должен начинаться с http:// или https:// (получено: ${raw})`);
  }
  return url;
}

function resolveToken() {
  const token = process.env.ADMIN_TOKEN ?? '';
  if (token.trim() === '') {
    fail('ADMIN_TOKEN не задан в окружении: без админ-токена сервер ответит 401');
  }
  return token;
}

async function postBatch(baseUrl, token, items, dryRun) {
  const request = { items, dryRun };
  let response;
  try {
    response = await fetch(`${baseUrl}/api/admin/nodes/batch-text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`сервер недоступен (${baseUrl}): ${reason}`);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const detail = payload && typeof payload === 'object' ? payload.error : null;
    const code = detail && typeof detail === 'object' ? detail.code : undefined;
    const message = detail && typeof detail === 'object' ? detail.message : undefined;
    const details = detail && typeof detail === 'object' && detail.details ? ` ${JSON.stringify(detail.details)}` : '';
    fail(`HTTP ${response.status} ${code ?? 'error'}: ${message ?? 'без описания'}${details}`);
  }
  if (!payload || typeof payload !== 'object') {
    fail('сервер вернул не JSON');
  }
  return payload;
}

async function confirmApply(count, baseUrl) {
  if (!process.stdin.isTTY) {
    fail('для --apply в неинтерактивном режиме нужен --yes');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await rl.question(`Применить ${count} операций к ${baseUrl}? Введите "yes": `)
    )
      .trim()
      .toLowerCase();
    return answer === 'yes';
  } finally {
    rl.close();
  }
}

function printPreview(preview) {
  for (const item of preview) {
    const fields = Array.isArray(item.fields) ? item.fields.join(', ') : '';
    console.log(`  ${item.id}: v${item.version} → v${item.nextVersion} (${fields})`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  if (args.apply && !args.yes && !process.stdin.isTTY) {
    fail('для --apply в неинтерактивном режиме нужен --yes');
  }

  const baseUrl = resolveUrl(args);
  const token = resolveToken();
  const items = parseOperations(readInput(args.file));

  console.log(`[batch-patch] ${args.apply ? 'APPLY' : 'DRY-RUN'}: ${items.length} операций → ${baseUrl}`);

  // Проверка всегда идёт через серверную dry-run-ветку batch-text.
  const preview = await postBatch(baseUrl, token, items, true);
  console.log(`[batch-patch] проверка пройдена: ${preview.count} операций, конфликтов нет.`);
  printPreview(Array.isArray(preview.preview) ? preview.preview : []);

  if (!args.apply) {
    console.log('[batch-patch] DRY-RUN: данные не изменены.');
    return;
  }

  const confirmed = args.yes ? true : await confirmApply(items.length, baseUrl);
  if (!confirmed) {
    console.log('[batch-patch] отменено: данные не изменены.');
    return;
  }

  const result = await postBatch(baseUrl, token, items, false);
  console.log(`[batch-patch] APPLY: обновлено узлов: ${result.count}.`);
  for (const node of Array.isArray(result.updated) ? result.updated : []) {
    console.log(`  ${node.id}: v${node.version}`);
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[batch-patch] ОШИБКА: ${message}`);
  process.exitCode = 1;
}
