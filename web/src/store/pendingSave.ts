/**
 * Устойчивый «pending save» для прогресса.
 *
 * Каждое локальное изменение получает монотонный seq и сразу попадает в
 * localStorage. Успешная отправка старого snapshot НЕ удаляет более свежий
 * pending. При восстановлении replay идёт через серверный merge, который
 * защищает заметки и чек-листы от устаревших snapshot (по lastVisit).
 */

import { emptyProgress } from '@skill-tree/shared';
import type { ProgressPayload } from '@/lib/types';

export interface PendingSave {
  payload: ProgressPayload;
  seq: number;
}

const PENDING_KEY = 'st:pending-save';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readPending(): PendingSave | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Partial<PendingSave>;
    if (!record.payload || typeof record.payload !== 'object') return null;
    const seq = typeof record.seq === 'number' && Number.isFinite(record.seq) ? record.seq : 0;
    const base = emptyProgress() as unknown as ProgressPayload;
    return { payload: { ...base, ...(record.payload as Partial<ProgressPayload>) }, seq };
  } catch {
    return null;
  }
}

export function writePending(payload: ProgressPayload, seq: number): void {
  const store = storage();
  if (!store) return;
  try {
    // Не перезаписываем более свежий pending старым snapshot.
    const existing = readPending();
    if (existing && existing.seq > seq) return;
    store.setItem(PENDING_KEY, JSON.stringify({ payload, seq }));
  } catch {
    // Хранилище недоступно — pending останется только в памяти до перезагрузки.
  }
}

/** Удаляет pending только если он не новее уже отправленного snapshot. */
export function clearPending(seq?: number): void {
  const store = storage();
  if (!store) return;
  try {
    if (seq !== undefined) {
      const existing = readPending();
      if (existing && existing.seq > seq) return;
    }
    store.removeItem(PENDING_KEY);
  } catch {
    // ignore
  }
}
