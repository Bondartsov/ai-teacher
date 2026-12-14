/**
 * CLI повышения пользователя до администратора (ADR-001, волна 3).
 *
 * Единственный легальный путь выдачи роли admin: через API роль не меняется.
 * Запуск (тот же раннер, что у seed):
 *
 *   npm run admin:promote --workspace server -- --login <логин>
 *
 * Идемпотентно: повторный promote уже-админа — успех. В stdout — только JSON
 * `{ok, login, role}`; секреты и хэши паролей в вывод и логи не попадают.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config';
import { openStore, type Store } from '../db';
import { logError, logInfo, logWarn } from '../logger';

/** Результат повышения: безопасен для stdout (без id-секретов и хэшей). */
export interface PromoteResult {
  ok: true;
  login: string;
  role: 'admin';
}

/**
 * Повышает пользователя с указанным логином до admin.
 * Нормализация логина — та же, что у регистрации: NFC, trim, нижний регистр.
 * Бросает Error без деталей БД, если пользователя нет или он удалён.
 */
export function promoteAdmin(store: Store, login: string): PromoteResult {
  const loginNorm = login.normalize('NFC').trim().toLowerCase();
  if (loginNorm === '') {
    throw new Error('Логин обязателен: укажите --login <логин>');
  }
  const user = store.findUserByLoginNorm(loginNorm);
  if (user === undefined || user.deletedAt !== null) {
    throw new Error('Пользователь не найден (или удалён)');
  }
  store.setUserRole(user.id, 'admin');
  return { ok: true, login: user.login, role: 'admin' };
}

const USAGE = 'Использование: npm run admin:promote --workspace server -- --login <логин>';

function parseLoginArg(args: readonly string[]): string | null {
  const index = args.indexOf('--login');
  if (index === -1 || index + 1 >= args.length) {
    return null;
  }
  const value = args[index + 1];
  return value !== undefined && value.trim() !== '' ? value : null;
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

function runCli(args: readonly string[]): void {
  const login = parseLoginArg(args);
  if (login === null) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  for (const warning of config.warnings) {
    logWarn('admin-promote', warning);
  }
  const store = openStore(config);
  try {
    const result = promoteAdmin(store, login);
    logInfo('admin-promote', 'user promoted', { login: result.login, role: result.role });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    store.close();
  }
}

if (isCliEntry()) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    logError('admin-promote', 'promote failed', error);
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Не удалось повысить пользователя'}\n`,
    );
    process.exitCode = 1;
  }
}
