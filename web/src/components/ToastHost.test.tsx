// @vitest-environment jsdom

/** Тост закрывается кнопкой (общий CSS-компонент без старого .show-конфликта). */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { ToastHost } from './ToastHost';

beforeEach(() => {
  useAppStore.setState({ toasts: [] });
});

afterEach(() => {
  cleanup();
  useAppStore.setState({ toasts: [] });
});

describe('ToastHost', () => {
  it('клик по крестику закрывает тост', () => {
    useAppStore.setState({
      toasts: [{ id: 't1', title: 'Готово', description: 'Сохранено', tone: 'success' }],
    });
    render(<ToastHost />);

    expect(screen.getByText('Готово')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.common.close }));

    expect(useAppStore.getState().toasts).toEqual([]);
  });
});
