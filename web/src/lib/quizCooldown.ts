/** Кулдаун квиза — 30 секунд после провала, в localStorage. */

const PREFIX = 'st:quiz-cooldown:';
const SKIP_PREFIX = 'st:quiz-skip:';
export const QUIZ_COOLDOWN_SECONDS = 30;

function readNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // localStorage недоступен — кулдаун просто не сохранится.
  }
}

export function getCooldownUntil(nodeId: string): number {
  return readNumber(`${PREFIX}${nodeId}`);
}

export function startCooldown(nodeId: string, seconds = QUIZ_COOLDOWN_SECONDS): number {
  const until = Date.now() + seconds * 1000;
  writeNumber(`${PREFIX}${nodeId}`, until);
  return until;
}

export function clearCooldown(nodeId: string): void {
  try {
    localStorage.removeItem(`${PREFIX}${nodeId}`);
  } catch {
    // ignore
  }
}

export function secondsLeft(until: number): number {
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

/** Пассивка «скип одного вопроса»: Этап 4. Ключ уже зарезервирован. */
export function hasDailySkip(nodeId: string): boolean {
  const key = `${SKIP_PREFIX}${nodeId}`;
  const today = new Date().toISOString().slice(0, 10);
  try {
    return localStorage.getItem(key) === today;
  } catch {
    return false;
  }
}
