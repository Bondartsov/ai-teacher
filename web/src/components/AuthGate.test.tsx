// @vitest-environment jsdom

/**
 * AuthGate (волна 4): anonymous уходит на /login с returnTo, authenticated
 * пропускает, loading показывает экран загрузки.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthGate } from './AuthGate';
import { useAuthStore } from '@/store/useAuthStore';

function renderGate(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>страница входа</p>} />
        <Route
          path="/profile"
          element={
            <AuthGate>
              <p>секрет профиля</p>
            </AuthGate>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null, status: 'loading' });
});

describe('AuthGate', () => {
  it('anonymous → Navigate на /login (returnTo формируется)', async () => {
    useAuthStore.setState({ user: null, status: 'anonymous' });
    renderGate('/profile');

    expect(await screen.findByText('страница входа')).toBeTruthy();
    expect(screen.queryByText('секрет профиля')).toBeNull();
  });

  it('authenticated пропускает содержимое', async () => {
    useAuthStore.setState({
      user: { id: 'u1', login: 'user1', role: 'user', createdAt: '2026-01-01T00:00:00.000Z' },
      status: 'authenticated',
    });
    renderGate('/profile');

    expect(await screen.findByText('секрет профиля')).toBeTruthy();
  });

  it('loading показывает загрузку, а не содержимое и не login', () => {
    useAuthStore.setState({ user: null, status: 'loading' });
    renderGate('/profile');

    expect(screen.getByText('Загружаем…')).toBeTruthy();
    expect(screen.queryByText('секрет профиля')).toBeNull();
    expect(screen.queryByText('страница входа')).toBeNull();
  });
});
