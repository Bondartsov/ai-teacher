/**
 * Пользовательские строки: плюрализация счётчиков, отсутствие жёстко
 * зашитых чисел дерева и актуальные формулировки ошибок/подсказок.
 */

import { describe, expect, it } from 'vitest';
import { plural, ru } from './ru';

describe('ru: home.eyebrow', () => {
  it('без аргумента — нейтральный заголовок', () => {
    expect(ru.home.eyebrow()).toBe('Атлас навыков');
  });

  it('плюрализация 1/2/5/12', () => {
    expect(ru.home.eyebrow(1)).toBe('Атлас навыков · 1 ветвь');
    expect(ru.home.eyebrow(2)).toBe('Атлас навыков · 2 ветви');
    expect(ru.home.eyebrow(5)).toBe('Атлас навыков · 5 ветвей');
    expect(ru.home.eyebrow(12)).toBe('Атлас навыков · 12 ветвей');
  });
});

describe('ru: home.orbitBranches', () => {
  it('плюрализация 1/2/5/12', () => {
    expect(ru.home.orbitBranches(1)).toBe('1 ветвь');
    expect(ru.home.orbitBranches(2)).toBe('2 ветви');
    expect(ru.home.orbitBranches(5)).toBe('5 ветвей');
    expect(ru.home.orbitBranches(12)).toBe('12 ветвей');
  });

  it('ноль и 21 — корректные формы', () => {
    expect(ru.home.orbitBranches(0)).toBe('0 ветвей');
    expect(ru.home.orbitBranches(21)).toBe('21 ветвь');
  });
});

describe('ru: admin.branches.lead', () => {
  it('подставляет число ветвей', () => {
    expect(ru.admin.branches.lead(0)).toBe(
      'Ветвей хаба: 0. Цвет — идентичность, статус — доступность.',
    );
    expect(ru.admin.branches.lead(1)).toBe(
      'Ветвей хаба: 1. Цвет — идентичность, статус — доступность.',
    );
    expect(ru.admin.branches.lead(12)).toBe(
      'Ветвей хаба: 12. Цвет — идентичность, статус — доступность.',
    );
  });
});

describe('ru: auth без жёстких чисел дерева', () => {
  it('portalMetrics и portalSceneCaption не содержат цифр', () => {
    for (const metric of ru.auth.portalMetrics) {
      expect(metric).not.toMatch(/\d/);
      expect(metric).not.toMatch(/ветв|узел/i);
    }
    expect(ru.auth.portalSceneCaption).not.toMatch(/\d/);
    expect(ru.auth.portalSceneCaption).not.toMatch(/ветв|узел/i);
    expect(ru.auth.portalEyebrow).toBe('Атлас навыков');
    expect(ru.auth.portalEyebrow).not.toMatch(/\d/);
  });

  it('portalLead и portalLeadRegister без чисел', () => {
    expect(ru.auth.portalLead).not.toMatch(/\d/);
    expect(ru.auth.portalLeadRegister).not.toMatch(/\d/);
  });
});

describe('ru: тексты ошибок и подсказок', () => {
  it('unauthorized и adminTokenRequired различаются', () => {
    expect(ru.errors.unauthorized).toBe('Требуется вход. Сессия истекла или прав недостаточно.');
    expect(ru.errors.adminTokenRequired).toBe('Введите токен администратора.');
    expect(ru.errors.unauthorized).not.toBe(ru.errors.adminTokenRequired);
  });

  it('квиз и практика — автозачёт без ручной отметки', () => {
    expect(ru.quiz.lead(80)).toBe('Порог — 80%. После сдачи узел засчитывается автоматически.');
    expect(ru.quiz.passNote).toBe('Отлично — узел засчитан автоматически.');
    expect(ru.node.quizRequired).toBe('Сначала сдайте квиз — узел засчитается сам.');
    expect(ru.node.emptyPractice).toBe('Практических шагов пока нет.');
  });

  it('подсказка иконки бейджа — только эмодзи, ветви — Lucide или эмодзи', () => {
    expect(ru.admin.achievements.iconHint).toBe('Эмодзи, например 🏅, 🧠, 🚀. До 16 символов.');
    expect(ru.admin.achievements.iconHint).not.toContain('Lucide');
    expect(ru.admin.branches.iconHint).toBe(
      'Имя Lucide: code, brain, database. Или эмодзи: 🧠, 🚀. До 16 символов.',
    );
  });

  it('подписи активности профиля зависят от недель', () => {
    expect(ru.profile.activityLeadServer(12)).toBe(
      'Активность за последние 12 недель по данным сервера: XP и завершённые узлы.',
    );
    expect(ru.profile.activityLeadLocal(12)).toBe(
      'Пока показана локальная история визитов на этом устройстве за 12 недель — серверные данные ещё не загружены.',
    );
  });
});

describe('plural', () => {
  it('русские формы 1/2/5/11/12', () => {
    expect(plural(1, 'ветвь', 'ветви', 'ветвей')).toBe('ветвь');
    expect(plural(2, 'ветвь', 'ветви', 'ветвей')).toBe('ветви');
    expect(plural(5, 'ветвь', 'ветви', 'ветвей')).toBe('ветвей');
    expect(plural(11, 'ветвь', 'ветви', 'ветвей')).toBe('ветвей');
    expect(plural(12, 'ветвь', 'ветви', 'ветвей')).toBe('ветвей');
  });
});
