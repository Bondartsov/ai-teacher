// @vitest-environment jsdom

/**
 * Компонентные тесты markdown в квизе (волна 3).
 *
 * Контракт:
 * 1) вопрос, варианты/пункты и подсказка рендерятся общим `<Markdown>` —
 *    жирный текст и ссылки реально попадают в DOM;
 * 2) санитизация не ослаблена: `<script>`, `onerror` и `javascript:` из
 *    текстов квиза не выполняются и не попадают в разметку.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quiz as QuizModel } from '@/lib/types';
import { Quiz } from './Quiz';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const XSS_SCRIPT = '<script>window.__xss = true;</script>';

function singleQuiz(overrides: Partial<QuizModel> = {}): QuizModel[] {
  return [
    {
      id: 'q1',
      type: 'single',
      q: '**Жирный** вопрос',
      options: [
        '**Вариант** [ссылка](https://example.com)',
        XSS_SCRIPT,
        '<img src="x" onerror="window.__xss = true">',
        '[опасная](javascript:window.__xss = true)',
      ],
      answer: 0,
      hint: `**Подсказка** ${XSS_SCRIPT}`,
      ...overrides,
    },
  ];
}

function assertNoXss(container: HTMLElement): void {
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('[onerror]')).toBeNull();

  const javascriptHrefs = [...container.querySelectorAll('a')]
    .map((anchor) => anchor.getAttribute('href') ?? '')
    .filter((href) => /^javascript:/i.test(href));
  expect(javascriptHrefs).toEqual([]);
  expect(container.innerHTML.toLowerCase()).not.toContain('onerror');
  expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
}

describe('Quiz markdown', () => {
  it('рендерит markdown в вопросе, вариантах и подсказке', () => {
    const { container } = render(
      <Quiz nodeId="node-1" quiz={singleQuiz()} onPassed={vi.fn()} />,
    );

    expect(container.querySelector('.quiz-q strong')?.textContent).toBe('Жирный');

    const link = container.querySelector<HTMLAnchorElement>(
      '.quiz-opt a[href="https://example.com"]',
    );
    expect(link).not.toBeNull();
    expect(link?.textContent).toBe('ссылка');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');

    // Подсказка скрыта до нажатия и рендерится тем же Markdown.
    expect(container.querySelector('.quiz-hint')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать подсказку' }));
    expect(container.querySelector('.quiz-hint strong')?.textContent).toBe('Подсказка');
  });

  it('не пропускает XSS из вопроса, вариантов и подсказки', () => {
    const { container } = render(
      <Quiz nodeId="node-1" quiz={singleQuiz()} onPassed={vi.fn()} />,
    );

    assertNoXss(container);

    fireEvent.click(screen.getByRole('button', { name: 'Показать подсказку' }));
    assertNoXss(container);
  });

  it('рендерит markdown в пунктах checklist', () => {
    const quiz: QuizModel[] = [
      {
        id: 'q1',
        type: 'checklist',
        q: 'Отметь верное',
        items: ['**Пункт** один', XSS_SCRIPT],
        answer: [0],
        hint: '',
      },
    ];
    const { container } = render(<Quiz nodeId="node-1" quiz={quiz} onPassed={vi.fn()} />);

    expect(container.querySelector('.quiz-opt strong')?.textContent).toBe('Пункт');
    assertNoXss(container);
  });
});
