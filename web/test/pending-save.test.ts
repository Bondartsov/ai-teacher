/**
 * Тесты жизненного цикла pending-save (F-03, ключи по пользователю — волна 4).
 * immediate persist, защита от устаревшего snapshot и изоляция pending A от B.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLegacyPending,
  clearPending,
  pendingKeyForUser,
  readLegacyPending,
  readPending,
  writePending,
} from '../src/store/pendingSave';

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
    clearPending('user-1');
    clearPending('user-2');
    clearLegacyPending();
  });

  it('сохраняет изменение сразу под ключом пользователя, без ожидания debounce/ошибки', () => {
    writePending('user-1', payload('правка'), 1);
    expect(readPending('user-1')).toEqual({ payload: payload('правка'), seq: 1 });
    expect(data.has(pendingKeyForUser('user-1'))).toBe(true);
    expect(readLegacyPending()).toBeNull();
  });

  it('старый snapshot не перезаписывает более свежий pending', () => {
    writePending('user-1', payload('свежая'), 5);
    writePending('user-1', payload('старая'), 3);
    expect(readPending('user-1')?.seq).toBe(5);
    expect(readPending('user-1')?.payload.notes['n-a']).toBe('свежая');
  });

  it('успешная отправка старого снимка не удаляет свежий pending', () => {
    writePending('user-1', payload('свежая'), 6);
    clearPending('user-1', 4); // отправлен снимок seq=4
    expect(readPending('user-1')?.seq).toBe(6);
  });

  it('успешная отправка актуального снимка очищает pending', () => {
    writePending('user-1', payload('актуальная'), 2);
    clearPending('user-1', 2);
    expect(readPending('user-1')).toBeNull();
  });

  it('pending пользователя A не виден и не очищается для B (изоляция)', () => {
    writePending('user-1', payload('чужой'), 7);
    expect(readPending('user-2')).toBeNull();
    clearPending('user-2', 7);
    // Pending A остался на месте: B его не флашит и не удаляет.
    expect(readPending('user-1')?.payload.notes['n-a']).toBe('чужой');
  });

  it('легаси pending читается только отдельным путём (claim) и очищается legacy-ключом', () => {
    data.set('st:pending-save', JSON.stringify({ payload: payload('легаси'), seq: 3 }));
    expect(readLegacyPending()?.payload.notes['n-a']).toBe('легаси');
    expect(readPending('user-1')).toBeNull();
    clearLegacyPending();
    expect(readLegacyPending()).toBeNull();
  });

  it('переживает отсутствие localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => writePending('user-1', payload('x'), 1)).not.toThrow();
    expect(readPending('user-1')).toBeNull();
    expect(() => clearPending('user-1', 1)).not.toThrow();
  });

  it('повреждённый payload нормализуется и не роняет чтение pending', () => {
    data.set(
      pendingKeyForUser('user-1'),
      JSON.stringify({
        payload: {
          notes: null,
          completedNodes: 'not-an-array',
          practiceChecklists: { n1: null },
          quizPassed: { n1: 'bad' },
          revision: '5',
        },
        seq: 4,
      }),
    );
    const read = readPending('user-1');
    expect(read?.seq).toBe(4);
    expect(read?.payload.notes).toEqual({});
    expect(read?.payload.completedNodes).toEqual([]);
    expect(read?.payload.practiceChecklists).toEqual({ n1: [] });
    expect(read?.payload.quizPassed).toEqual({});
    expect(read?.payload.revision).toBe(0);
  });
});
