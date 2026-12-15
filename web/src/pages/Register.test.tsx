// @vitest-environment jsdom

/**
 * Регистрация (портал «Врата Меридиана»): несовпадение паролей показывает
 * человеческий текст из локали и не вызывает signUp; форма доступна по меткам.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ru } from '@/locales/ru';
import { useAuthStore } from '@/store/useAuthStore';
import { Register } from './Register';

const initialAuthState = useAuthStore.getState();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState(initialAuthState);
});

describe('Register', () => {
  it('показывает портал и не отправляет форму при несовпадении паролей', async () => {
    const signUp = vi.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ signUp, user: null, status: 'anonymous' });

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Register />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: ru.auth.portalName })).toBeTruthy();
    expect(screen.getByRole('heading', { name: ru.auth.registerTitle })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Логин/), { target: { value: 'new-user' } });
    fireEvent.change(screen.getByLabelText(/^Пароль/), { target: { value: 'password-one' } });
    fireEvent.change(screen.getByLabelText(/Повторите пароль/), { target: { value: 'password-two' } });
    fireEvent.click(screen.getByRole('button', { name: ru.auth.submitRegister }));

    expect(await screen.findByText(ru.auth.errors.passwordMismatch)).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });
});
