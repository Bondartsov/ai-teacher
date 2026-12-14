/**
 * Пароли и валидация входа (ADR-001).
 *
 * Проверяем формат scrypt-строки, разные соли, кириллицу, устойчивость к
 * битому формату (false, а не исключение), dummy-путь для несуществующего
 * логина и границы validateLogin/validatePassword.
 */

import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  DUMMY_HASH,
  hashPassword,
  validateLogin,
  validatePassword,
  verifyPassword,
  verifyPasswordDummy,
} from '../src/password';

const PLAIN = 'Надёжный-пароль-42';
const FORMAT = /^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/;

describe('hashPassword', () => {
  it('возвращает scrypt-строку с солью 16 байт и ключом 64 байта', async () => {
    const stored = await hashPassword(PLAIN);
    expect(stored).toMatch(FORMAT);
    expect(stored.split('$')).toHaveLength(6);
  });

  it('разные соли дают разные хэши одного пароля', async () => {
    const first = await hashPassword(PLAIN);
    const second = await hashPassword(PLAIN);
    expect(first).not.toBe(second);
    expect(first.split('$')[4]).not.toBe(second.split('$')[4]);
    expect(first.split('$')[5]).not.toBe(second.split('$')[5]);
  });
});

describe('verifyPassword', () => {
  it('принимает верный пароль и отвергает неверный', async () => {
    const stored = await hashPassword(PLAIN);
    await expect(verifyPassword(PLAIN, stored)).resolves.toBe(true);
    await expect(verifyPassword(`${PLAIN}!`, stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);
  });

  it('работает с кириллическим паролем', async () => {
    const cyrillic = 'Пароль-Кириллица-1';
    const stored = await hashPassword(cyrillic);
    await expect(verifyPassword(cyrillic, stored)).resolves.toBe(true);
    await expect(verifyPassword('Пароль-Кириллица-2', stored)).resolves.toBe(false);
  });

  it('битый формат — false без исключения', async () => {
    const broken = [
      '',
      'garbage',
      'scrypt$16384$8$1$onlyfive',
      `bcrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`,
      'scrypt$999999$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'scrypt$16384$0$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'scrypt$16384$8$1$***$***',
      // Валидная соль, но короткий ключ: длина не совпадает с 64 байтами.
      'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAA',
    ];
    for (const stored of broken) {
      await expect(verifyPassword(PLAIN, stored)).resolves.toBe(false);
    }
  });

  it('DUMMY_HASH — валидный формат, проверка всегда false', async () => {
    expect(DUMMY_HASH).toMatch(FORMAT);
    await expect(verifyPasswordDummy(PLAIN)).resolves.toBe(false);
    await expect(verifyPassword(PLAIN, DUMMY_HASH)).resolves.toBe(false);
  });
});

describe('validateLogin', () => {
  it('обрезает пробелы и считает loginNorm в нижнем регистре', () => {
    expect(validateLogin('  Алексей ')).toEqual({ login: 'Алексей', loginNorm: 'алексей' });
    expect(validateLogin('User.Name-1')).toEqual({
      login: 'User.Name-1',
      loginNorm: 'user.name-1',
    });
    expect(validateLogin('a'.repeat(32)).login).toHaveLength(32);
  });

  it('нормализует Unicode NFC: визуально одинаковые логины дают один loginNorm', () => {
    const composed = 'Ййй'; // три символа, первый — U+0419
    const decomposed = 'И\u0306йй'; // И + combining breve + два «й»
    const normalized = validateLogin(decomposed);
    expect(normalized.login).toBe(composed);
    expect(normalized.loginNorm).toBe(validateLogin(composed).loginNorm);
  });

  it('отвергает пустой, короткий, длинный и недопустимые символы', () => {
    for (const login of ['', 'ab', 'a'.repeat(33), 'bad login', 'bad@login', 'логин!', '  x  ']) {
      expect(() => validateLogin(login)).toThrow(ZodError);
    }
  });
});

describe('validatePassword', () => {
  it('принимает границы 8 и 128 символов', () => {
    expect(validatePassword('12345678')).toBe('12345678');
    expect(validatePassword('a'.repeat(128))).toHaveLength(128);
    expect(validatePassword('Кириллица-8')).toBe('Кириллица-8');
  });

  it('отвергает короче 8 и длиннее 128', () => {
    for (const PLAIN of ['', '1234567', 'a'.repeat(129)]) {
      expect(() => validatePassword(PLAIN)).toThrow(ZodError);
    }
  });
});
