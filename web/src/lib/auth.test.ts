/**
 * safeReturnTo (N1 волны 4): внешний open-redirect через //, /\ и абсолютные
 * URL отклоняется; локальные пути пропускаются как есть.
 */

import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './auth';

describe('safeReturnTo', () => {
  it('отклоняет //evil.example', () => {
    expect(safeReturnTo('//evil.example')).toBe('/');
  });

  it('отклоняет /\\evil.example', () => {
    expect(safeReturnTo('/\\evil.example')).toBe('/');
  });

  it('отклоняет https://evil.example', () => {
    expect(safeReturnTo('https://evil.example')).toBe('/');
  });

  it('отклоняет путь с обратным слешем в середине', () => {
    expect(safeReturnTo('/foo\\bar')).toBe('/');
  });

  it('пропускает локальные пути /profile и /login', () => {
    expect(safeReturnTo('/profile')).toBe('/profile');
    expect(safeReturnTo('/login')).toBe('/login');
    expect(safeReturnTo('/search?q=узел')).toBe('/search?q=узел');
  });

  it('пустое и отсутствующее значение → /', () => {
    expect(safeReturnTo('')).toBe('/');
    expect(safeReturnTo(null)).toBe('/');
    expect(safeReturnTo(undefined)).toBe('/');
  });
});
