/**
 * Тонкие вызовы auth/me API (ADR-001, волна 4) через общий request helper.
 *
 * Сессия живёт только в httpOnly-cookie: токен в localStorage/sessionStorage
 * не пишется никогда. Ошибки — ApiError с машиночитаемым code из конверта.
 */

import type { ProgressPayload, QuizAttemptRecord, UserStats } from '@skill-tree/shared';
import type { PublicUser } from '@skill-tree/shared';
import { isApiError, request } from './api';
import { ru } from '@/locales/ru';

export interface AuthUserResponse {
  user: PublicUser;
}

export interface ClaimResponse {
  claimed: boolean;
  progress: ProgressPayload;
}

export interface QuizAttemptResponse {
  id: number;
  bestScore: number;
  passed: boolean;
}

export async function register(
  login: string,
  password: string,
  remember?: boolean,
): Promise<AuthUserResponse> {
  return request<AuthUserResponse>('/api/auth/register', {
    method: 'POST',
    body: { login, password, ...(remember === undefined ? {} : { remember }) },
  });
}

export async function login(
  loginName: string,
  password: string,
  remember?: boolean,
): Promise<AuthUserResponse> {
  return request<AuthUserResponse>('/api/auth/login', {
    method: 'POST',
    body: { login: loginName, password, ...(remember === undefined ? {} : { remember }) },
  });
}

export async function logout(): Promise<void> {
  await request<void>('/api/auth/logout', { method: 'POST', body: {} });
}

export async function logoutAll(): Promise<void> {
  await request<void>('/api/auth/logout-all', { method: 'POST', body: {} });
}

export async function me(signal?: AbortSignal): Promise<AuthUserResponse> {
  return request<AuthUserResponse>('/api/auth/me', { signal });
}

export async function claimProgress(input: {
  progress: ProgressPayload;
  visits: string[];
}): Promise<ClaimResponse> {
  return request<ClaimResponse>('/api/auth/claim', {
    method: 'POST',
    body: { progress: input.progress, visits: input.visits },
  });
}

export async function getMyStats(signal?: AbortSignal): Promise<UserStats> {
  return request<UserStats>('/api/me/stats', { signal });
}

export async function listMyAttempts(
  limit = 50,
  signal?: AbortSignal,
): Promise<{ attempts: QuizAttemptRecord[] }> {
  return request<{ attempts: QuizAttemptRecord[] }>(
    `/api/quiz-attempts?limit=${encodeURIComponent(String(limit))}`,
    { signal },
  );
}

export async function recordQuizAttempt(
  nodeId: string,
  score: number,
): Promise<QuizAttemptResponse> {
  return request<QuizAttemptResponse>('/api/quiz-attempts', {
    method: 'POST',
    body: { nodeId, score },
  });
}

export async function postActivity(day: string): Promise<void> {
  await request<void>('/api/activity', { method: 'POST', body: { day } });
}

/** Человеческий текст ошибки auth по коду конверта; секреты в сообщение не попадают. */
export function authErrorMessage(error: unknown): string {
  if (!isApiError(error)) return ru.errors.unknown;
  switch (error.code) {
    case 'invalid_credentials':
      return ru.auth.errors.invalidCredentials;
    case 'login_taken':
      return ru.auth.errors.loginTaken;
    case 'user_blocked':
      return ru.auth.errors.userBlocked;
    case 'rate_limited':
      return ru.auth.errors.rateLimited;
    case 'validation_failed':
    case 'validation_error':
      return ru.auth.errors.validation;
    case 'NETWORK':
    case 'TIMEOUT':
      return ru.errors.network;
    default:
      return error.message || ru.errors.unknown;
  }
}

/**
 * Безопасный returnTo после входа: только локальный путь с одного '/'.
 * Отклоняем '//host', '/\host' и любой обратный слеш: браузеры трактуют
 * их как внешний URL (open-redirect недопустим).
 */
const UNSAFE_RETURN_PREFIX = /^\/[\/\\]/;

export function safeReturnTo(value: string | null | undefined): string {
  if (typeof value !== 'string' || value === '') return '/';
  if (value.includes('\\') || UNSAFE_RETURN_PREFIX.test(value)) return '/';
  if (!value.startsWith('/')) return '/';
  return value;
}
