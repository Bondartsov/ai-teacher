// @vitest-environment jsdom

/** Импорт данных: показ замечаний валидатора и инвалидация кэшей после успеха. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { DataAdmin } from './DataAdmin';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminExport: vi.fn(),
    adminImport: vi.fn(),
  };
});

function makeBundleFile() {
  const raw = JSON.stringify({ branches: [], nodes: [], achievements: [] });
  const file = new File([raw], 'bundle.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(raw) });
  return file;
}

function renderAdmin() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <DataAdmin />
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

async function chooseFile() {
  const input = screen.getByLabelText(ru.admin.data.importFile);
  fireEvent.change(input, { target: { files: [makeBundleFile()] } });
  const apply = screen.getByRole('button', { name: ru.admin.data.apply });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);
}

beforeEach(() => {
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  vi.mocked(api.adminExport).mockReset();
  vi.mocked(api.adminImport).mockReset();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DataAdmin', () => {
  it('показывает details.report.issues при ошибке валидации импорта', async () => {
    vi.mocked(api.adminImport).mockRejectedValue(
      new api.ApiError('Ошибка валидации', {
        status: 400,
        code: 'validation_failed',
        details: {
          report: {
            issues: [{ entity: 'node:n1', message: 'узел требует сам себя' }],
          },
        },
      }),
    );
    renderAdmin();
    await chooseFile();

    expect(await screen.findByText('node:n1: узел требует сам себя')).toBeTruthy();
  });

  it('после успешного импорта инвалидирует кэши admin/tree/node', async () => {
    const { queryClient } = renderAdmin();
    queryClient.setQueryData(['admin', 'branches'], []);
    queryClient.setQueryData(['tree', 'public'], { branches: [] });
    queryClient.setQueryData(['node', 'n1'], { id: 'n1' });
    vi.mocked(api.adminImport).mockResolvedValue({
      ok: true,
      mode: 'merge',
      imported: { branches: 0, nodes: 0, achievements: 0 },
    });

    await chooseFile();
    await waitFor(() => expect(api.adminImport).toHaveBeenCalledTimes(1));

    await waitFor(() => {
      expect(queryClient.getQueryState(['admin', 'branches'])?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(['tree', 'public'])?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(['node', 'n1'])?.isInvalidated).toBe(true);
    });
  });
});
