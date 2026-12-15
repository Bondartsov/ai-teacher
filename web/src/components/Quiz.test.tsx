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
      <Quiz nodeId="node-1" passThreshold={80} quiz={singleQuiz()} onPassed={vi.fn()} />,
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
      <Quiz nodeId="node-1" passThreshold={80} quiz={singleQuiz()} onPassed={vi.fn()} />,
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
    const { container } = render(<Quiz nodeId="node-1" passThreshold={80} quiz={quiz} onPassed={vi.fn()} />);

    expect(container.querySelector('.quiz-opt strong')?.textContent).toBe('Пункт');
    assertNoXss(container);
  });

  it('объяснение спойлерится только после проверки и рендерится общим Markdown', () => {
    const quiz = singleQuiz({
      explanation: '**Объяснение** [источник](https://example.com)',
    });
    const { container } = render(<Quiz nodeId="node-1" passThreshold={80} quiz={quiz} onPassed={vi.fn()} />);

    // Q1: до проверки ответа кнопки и текста объяснения нет.
    expect(screen.queryByRole('button', { name: 'Показать объяснение' })).toBeNull();
    expect(container.textContent).not.toContain('Объяснение');

    fireEvent.click(container.querySelector<HTMLInputElement>('input[type="radio"]')!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));

    const button = screen.getByRole('button', { name: 'Показать объяснение' });
    expect(container.querySelector('.quiz-hint')).toBeNull();
    fireEvent.click(button);

    const explanation = container.querySelector('.quiz-hint');
    expect(explanation?.querySelector('strong')?.textContent).toBe('Объяснение');
    expect(explanation?.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(screen.getByRole('button', { name: 'Скрыть объяснение' })).toBeTruthy();
  });

  it('объяснение не пропускает XSS', () => {
    const quiz = singleQuiz({
      explanation: `**Объяснение** ${XSS_SCRIPT} <img src="x" onerror="window.__xss = true"> [опасная](javascript:window.__xss = true)`,
    });
    const { container } = render(<Quiz nodeId="node-1" passThreshold={80} quiz={quiz} onPassed={vi.fn()} />);

    fireEvent.click(container.querySelector<HTMLInputElement>('input[type="radio"]')!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Показать объяснение' }));

    assertNoXss(container);
  });

  it('смена ответа закрывает объяснение и сбрасывает проверку', () => {
    const quiz = singleQuiz({ explanation: '**Объяснение**' });
    const { container } = render(<Quiz nodeId="node-reset" passThreshold={80} quiz={quiz} onPassed={vi.fn()} />);
    const options = container.querySelectorAll<HTMLInputElement>('input[type="radio"]');

    fireEvent.click(options[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Показать объяснение' }));
    expect(container.querySelector('.quiz-hint')).not.toBeNull();

    // Ответ меняется — объяснение не должно оставаться открытым.
    fireEvent.click(options[1]!);
    expect(screen.queryByRole('button', { name: /объяснение/i })).toBeNull();
    expect(container.textContent).not.toContain('Объяснение');

    // Повторная проверка снова даёт кнопку, но объяснение закрыто.
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(screen.getByRole('button', { name: 'Показать объяснение' })).toBeTruthy();
    expect(container.querySelector('.quiz-hint')).toBeNull();
  });

  it('onAttempt вызывается и при провале, и при успехе', () => {
    const quiz: QuizModel[] = [
      { id: 'q1', type: 'single', q: 'Первый?', options: ['да', 'нет'], answer: 0 },
    ];
    const onAttempt = vi.fn();
    const onPassed = vi.fn();
    const { container } = render(
      <Quiz
        nodeId="attempt-node"
        passThreshold={80}
        quiz={quiz}
        onAttempt={onAttempt}
        onPassed={onPassed}
      />,
    );
    fireEvent.click(container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(onAttempt).toHaveBeenCalledWith(0, false);
    expect(onPassed).not.toHaveBeenCalled();

    // Кулдаун после провала снимаем локально, чтобы проверить успешную попытку.
    window.localStorage.clear();
    cleanup();
    const second = render(
      <Quiz
        nodeId="attempt-node-ok"
        passThreshold={80}
        quiz={quiz}
        onAttempt={onAttempt}
        onPassed={onPassed}
      />,
    );
    fireEvent.click(second.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(onAttempt).toHaveBeenCalledWith(100, true);
    expect(onPassed).toHaveBeenCalledWith(100);
  });

  it('порог приходит пропом: 50% проходит при 50 и не проходит при 80', () => {
    const quiz: QuizModel[] = [
      { id: 'q1', type: 'single', q: 'Первый?', options: ['да', 'нет'], answer: 0 },
      { id: 'q2', type: 'single', q: 'Второй?', options: ['да', 'нет'], answer: 0 },
    ];
    const onPassed = vi.fn();
    const first = render(<Quiz nodeId="threshold-50" passThreshold={50} quiz={quiz} onPassed={onPassed} />);
    // 1 из 2 верно = 50%.
    fireEvent.click(first.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!);
    fireEvent.click(first.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[3]!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(onPassed).toHaveBeenCalledWith(50);

    first.unmount();
    window.localStorage.clear();
    const second = render(<Quiz nodeId="threshold-80" passThreshold={80} quiz={quiz} onPassed={onPassed} />);
    fireEvent.click(second.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!);
    fireEvent.click(second.container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[3]!);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));

    expect(onPassed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Пока не хватает')).toBeTruthy();
  });
});
