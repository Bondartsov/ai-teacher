/**
 * Q3: порог сдачи квиза из окружения. Не секрет — уходит клиенту.
 * Проверяем дефолт из shared, override и отказ на некорректных значениях.
 */

import { describe, expect, it } from 'vitest';
import { QUIZ_PASS_THRESHOLD } from '@skill-tree/shared';
import { loadConfig } from '../src/config';

describe('TRUST_PROXY из env', () => {
  it('по умолчанию выключен; поддерживает true, число hop и список IP', () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: '' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadConfig({ TRUST_PROXY: '127.0.0.1, 10.0.0.1' }).trustProxy).toEqual([
      '127.0.0.1',
      '10.0.0.1',
    ]);
  });
});

describe('ADR-001: cookie, TTL и CSRF из env', () => {
  it('по умолчанию Secure выключен, TTL 12/30, csrfOrigins — локальные хосты', () => {
    const config = loadConfig({});
    expect(config.cookieSecure).toBe(false);
    expect(config.sessionTtlHours).toBe(12);
    expect(config.rememberTtlDays).toBe(30);
    expect(config.csrfOrigins).toEqual(['localhost', '127.0.0.1']);
    expect(config.warnings.some((warning) => warning.includes('COOKIE_SECURE'))).toBe(true);
  });

  it('пустые COOKIE_SECURE/CORS_HOSTS (как из docker-compose ${VAR:-}) — как неустановленные', () => {
    const config = loadConfig({ COOKIE_SECURE: '', CORS_HOSTS: '' });
    expect(config.cookieSecure).toBe(false);
    expect(config.csrfOrigins).toEqual(['localhost', '127.0.0.1']);
  });

  it('COOKIE_SECURE=1 включает Secure, CORS_HOSTS нормализуется', () => {
    const config = loadConfig({
      COOKIE_SECURE: '1',
      CORS_HOSTS: ' Example.COM, test.local ,, ',
    });
    expect(config.cookieSecure).toBe(true);
    expect(config.csrfOrigins).toEqual(['example.com', 'test.local']);
    expect(config.warnings.some((warning) => warning.includes('COOKIE_SECURE'))).toBe(false);
  });
});

describe('QUIZ_PASS_THRESHOLD из env', () => {
  it('по умолчанию совпадает с shared-константой', () => {
    expect(loadConfig({}).quizPassThreshold).toBe(QUIZ_PASS_THRESHOLD);
  });

  it('принимает override в допустимых границах', () => {
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '1' }).quizPassThreshold).toBe(1);
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '70' }).quizPassThreshold).toBe(70);
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '100' }).quizPassThreshold).toBe(100);
  });

  it('пустое значение трактуется как дефолт', () => {
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '' }).quizPassThreshold).toBe(QUIZ_PASS_THRESHOLD);
  });

  it('отвергает 0, >100, дробное и нечисловое значение', () => {
    for (const value of ['0', '101', '79.5', 'abc']) {
      expect(() => loadConfig({ QUIZ_PASS_THRESHOLD: value })).toThrow(/QUIZ_PASS_THRESHOLD/);
    }
  });
});
