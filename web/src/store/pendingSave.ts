/**
 * Устойчивый «pending save» для прогресса, ключи — по пользователю (волна 4).
 *
 * Каждое локальное изменение получает монотонный seq и сразу попадает в
 * localStorage под ключом `st:pending-save:<userId>`. Чужой pending не
 * читается и не отправляется: replay возможен только для текущего userId.
 * Легаси-ключ `st:pending-save` (без суффикса) — только источник claim:
 * читается один раз при переносе и затем удаляется.
 */

import { emptyProgress } from '@skill-tree/shared';
import type { ProgressPayload } from '@/lib/types';

export interface PendingSave {
  payload: ProgressPayload;
  seq: number;
}

/** Легаси-ключ без userId: только источник claim, никогда — replay. */
export const LEGACY_PENDING_KEY = 'st:pending-save';

export function pendingKeyForUser(userId: string): string {
  return `st:pending-save:${userId}`;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readFromKey(key: string): PendingSave | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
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

/** Pending текущего пользователя; чужой ключ не затрагивается. */
export function readPending(userId: string): PendingSave | null {
  return readFromKey(pendingKeyForUser(userId));
}

/** Легаси pending без суффикса — только для сборки claim payload. */
export function readLegacyPending(): PendingSave | null {
  return readFromKey(LEGACY_PENDING_KEY);
}

export function writePending(userId: string, payload: ProgressPayload, seq: number): void {
  const store = storage();
  if (!store) return;
  try {
    // Не перезаписываем более свежий pending старым snapshot.
    const existing = readPending(userId);
    if (existing && existing.seq > seq) return;
    store.setItem(pendingKeyForUser(userId), JSON.stringify({ payload, seq }));
  } catch {
    // Хранилище недоступно — pending останется только в памяти до перезагрузки.
  }
}

/** Удаляет pending пользователя только если он не новее уже отправленного snapshot. */
export function clearPending(userId: string, seq?: number): void {
  const store = storage();
  if (!store) return;
  try {
    if (seq !== undefined) {
      const existing = readPending(userId);
      if (existing && existing.seq > seq) return;
    }
    store.removeItem(pendingKeyForUser(userId));
  } catch {
    // ignore
  }
}

/** Удаляет легаси pending после успешного (или 409) claim. */
export function clearLegacyPending(): void {
  try {
    storage()?.removeItem(LEGACY_PENDING_KEY);
  } catch {
    // ignore
  }
}
