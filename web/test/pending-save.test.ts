/**
 * Тесты жизненного цикла pending-save (F-03).
 * Проверяют immediate persist, защиту от устаревшего snapshot и то, что
 * успешная отправка старого снимка не удаляет более свежий pending.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPending, readPending, writePending } from '../src/store/pendingSave';

function store(): Map<string, string> {
  return new Map<string, string>();
}

function installLocalStorage(data: Map<string, string>): void {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  });
}

function payload(note: string): ProgressPayload {
  return {
    ...(emptyProgress() as unknown as ProgressPayload),
    lastVisit: '2026-06-01T00:00:00.000Z',
    notes: { 'n-a': note },
  };
}

describe('pendingSave', () => {
  let data: Map<string, string>;

  beforeEach(() => {
    data = store();
    installLocalStorage(data);
    clearPending();
  });

  it('сохраняет изменение сразу, без ожидания debounce/ошибки', () => {
    writePending(payload('правка'), 1);
    expect(readPending()).toEqual({ payload: payload('правка'), seq: 1 });
  });

  it('старый snapshot не перезаписывает более свежий pending', () => {
    writePending(payload('свежая'), 5);
    writePending(payload('старая'), 3);
    expect(readPending()?.seq).toBe(5);
    expect(readPending()?.payload.notes['n-a']).toBe('свежая');
  });

  it('успешная отправка старого снимка не удаляет свежий pending', () => {
    writePending(payload('свежая'), 6);
    clearPending(4); // отправлен снимок seq=4
    expect(readPending()?.seq).toBe(6);
  });

  it('успешная отправка актуального снимка очищает pending', () => {
    writePending(payload('актуальная'), 2);
    clearPending(2);
    expect(readPending()).toBeNull();
  });

  it('переживает отсутствие localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => writePending(payload('x'), 1)).not.toThrow();
    expect(readPending()).toBeNull();
    expect(() => clearPending(1)).not.toThrow();
  });
});
