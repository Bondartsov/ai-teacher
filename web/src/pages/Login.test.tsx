// @vitest-environment jsdom

/**
 * Форма входа (волна 4): ошибка invalid_credentials показывает человеческий
 * текст из локали, а не сырое сообщение сервера.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAuthStore } from '@/store/useAuthStore';
import { Login } from './Login';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Login', () => {
  it('invalid_credentials → «Неверный логин или пароль.»', async () => {
    const signIn = vi
      .fn()
      .mockRejectedValue(
        new ApiError('Неверный логин или пароль', { status: 401, code: 'invalid_credentials' }),
      );
    useAuthStore.setState({ signIn, user: null, status: 'anonymous' });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Login />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Логин/), { target: { value: 'user1' } });
    fireEvent.change(screen.getByLabelText(/Пароль/), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: ru.auth.submitLogin }));

    expect(await screen.findByText(ru.auth.errors.invalidCredentials)).toBeTruthy();
    expect(signIn).toHaveBeenCalledWith('user1', 'wrong-password', false);
  });
});
