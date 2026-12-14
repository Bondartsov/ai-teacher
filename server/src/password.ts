/**
 * Криптография паролей и валидация логина/пароля (ADR-001).
 *
 * Формат хранения: `scrypt$N$r$p$<salt b64url>$<hash b64url>` — параметры
 * записаны в строку, поэтому их можно менять без миграции формата. Пароль
 * никогда не логируется и не покидает этот модуль: наружу уходят только хэш
 * и результат проверки.
 *
 * Модуль чистый: без БД, HTTP и логирования — это упрощает тесты и позволяет
 * использовать его и в CLI, и в роутах.
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';

/** Параметры scrypt по умолчанию (N=2^14, r=8, p=1 — рекомендованный baseline). */
export const SCRYPT_N = 16_384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;

const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MAX_MEM = 64 * 1024 * 1024;

const PREFIX = 'scrypt';

/** Границы логина: 3..32 символа после trim. */
export const LOGIN_MIN_LENGTH = 3;
export const LOGIN_MAX_LENGTH = 32;

/** Границы пароля: 8..128 символов (пробелы значимы, не обрезаются). */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Промис-обёртка scrypt с явным типом: у функции несколько перегрузок. */
const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** Вычисляет scrypt-ключ с параметрами из строки хранения. */
function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  cost: number,
  blockSize: number,
  parallelization: number,
): Promise<Buffer> {
  return scryptAsync(password, salt, keyLength, {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: MAX_MEM,
  });
}

/**
 * Хэширует пароль. Каждый вызов — новая соль, поэтому одинаковые пароли
 * дают разные хэши.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, KEY_BYTES, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return [
    PREFIX,
    String(SCRYPT_N),
    String(SCRYPT_R),
    String(SCRYPT_P),
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

interface ScryptParams {
  cost: number;
  blockSize: number;
  parallelization: number;
  salt: Buffer;
  key: Buffer;
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

/** Разбирает строку хранения; null — битый формат/недопустимые параметры. */
function parseStoredHash(stored: string): ScryptParams | null {
  const parts = stored.split('$');
  if (parts.length !== 6) {
    return null;
  }
  const [prefix, rawCost, rawBlockSize, rawParallelization, rawSalt, rawKey] = parts;
  if (prefix !== PREFIX) {
    return null;
  }

  const cost = Number(rawCost);
  const blockSize = Number(rawBlockSize);
  const parallelization = Number(rawParallelization);
  if (
    !Number.isInteger(cost) ||
    !isPowerOfTwo(cost) ||
    cost < 1024 ||
    cost > 1_048_576 ||
    !Number.isInteger(blockSize) ||
    blockSize < 1 ||
    blockSize > 32 ||
    !Number.isInteger(parallelization) ||
    parallelization < 1 ||
    parallelization > 16
  ) {
    return null;
  }

  const base64url = /^[A-Za-z0-9_-]+$/;
  if (!base64url.test(rawSalt) || !base64url.test(rawKey)) {
    return null;
  }
  const salt = Buffer.from(rawSalt, 'base64url');
  const key = Buffer.from(rawKey, 'base64url');
  if (salt.length < 8 || salt.length > 64 || key.length < 32 || key.length > 128) {
    return null;
  }

  return { cost, blockSize, parallelization, salt, key };
}

/**
 * Проверяет пароль по строке хранения. Битый формат — false без исключения,
 * чтобы повреждённая запись не превращалась в 500.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const params = parseStoredHash(stored);
  if (!params) {
    return false;
  }
  try {
    const actual = await deriveKey(
      password,
      params.salt,
      params.key.length,
      params.cost,
      params.blockSize,
      params.parallelization,
    );
    if (actual.length !== params.key.length) {
      return false;
    }
    return timingSafeEqual(actual, params.key);
  } catch {
    return false;
  }
}

/**
 * Валидный хэш-«пустышка» для несуществующего логина: проверка идёт тем же
 * путём и тем же временем, что для реального пользователя. Пароль-источник
 * не используется нигде и не является секретом.
 */
export const DUMMY_HASH =
  'scrypt$16384$8$1$NBCYigq3iEFKIU8MPSk2pw$ovNVOYPQjgcR_qARKPQmHwuT_IZfP7jBv_gtY4VBN_-Ztuiw7h6zn1mgXd5wIs2ZIyPSLEAX1tIAG7lby6tD_Q';

/**
 * Проверка пароля для отсутствующего логина: тот же расчёт, всегда false.
 * Вызывающий получает одинаковое время ответа для «нет пользователя» и
 * «неверный пароль».
 */
export async function verifyPasswordDummy(password: string): Promise<boolean> {
  return verifyPassword(password, DUMMY_HASH);
}

/** Допустимые символы логина: буквы (кириллица включена), цифры, `_ - .`. */
const LOGIN_PATTERN = /^[\p{L}\p{N}_.-]+$/u;

/**
 * Схема логина: NFC, trim, 3..32 символа и допустимые символы.
 * NFC до проверок: визуально одинаковые «й» (U+0439 и U+0438+U+0306)
 * не должны проходить UNIQUE как разные логины.
 */
export const LoginSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.normalize('NFC') : value),
  z
    .string()
    .trim()
    .min(LOGIN_MIN_LENGTH, `Логин: минимум ${LOGIN_MIN_LENGTH} символа`)
    .max(LOGIN_MAX_LENGTH, `Логин: максимум ${LOGIN_MAX_LENGTH} символов`)
    .regex(LOGIN_PATTERN, 'Логин: буквы, цифры, дефис, подчёркивание и точка'),
);

/** Схема пароля: 8..128 символов, без trim (пробелы значимы). */
export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Пароль: минимум ${PASSWORD_MIN_LENGTH} символов`)
  .max(PASSWORD_MAX_LENGTH, `Пароль: максимум ${PASSWORD_MAX_LENGTH} символов`);

export interface ValidatedLogin {
  /** Логин в том виде, в котором его ввели (после trim). */
  login: string;
  /** Ключ UNIQUE-проверки: нижний регистр, кириллица сохраняется. */
  loginNorm: string;
}

/**
 * Валидирует логин и считает нормализованную форму. Бросает ZodError —
 * тот же стиль, что у остальных схем сервера.
 */
export function validateLogin(login: string): ValidatedLogin {
  const value = LoginSchema.parse(login);
  return { login: value, loginNorm: value.toLowerCase() };
}

/** Валидирует пароль по длине. Бросает ZodError. */
export function validatePassword(password: string): string {
  return PasswordSchema.parse(password);
}
