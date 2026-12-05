import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCompleteLesson } from '../useProgress';
import { progressApi } from '@/api';

jest.mock('@/api', () => ({
  progressApi: { getProgress: jest.fn(), completeLesson: jest.fn() },
}));

const mockedComplete = progressApi.completeLesson as jest.Mock;

const clients: QueryClient[] = [];

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  const spy = jest.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, spy, wrapper };
}

const payload = { lessonId: 'l1', score: 1 } as never;

describe('useCompleteLesson (A03-AC-9)', () => {
  beforeEach(() => mockedComplete.mockReset());
  afterEach(() => {
    clients.splice(0).forEach((c) => c.clear());
  });

  it('A03-AC-9: a completed lesson invalidates the cached progress', async () => {
    mockedComplete.mockResolvedValue({});
    const { client, spy, wrapper } = setup();
    client.setQueryData(['progress'], { stats: {} });
    const { result } = await renderHook(() => useCompleteLesson(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync(payload);
    });
    await waitFor(() => expect(client.getQueryState(['progress'])?.isInvalidated).toBe(true));

    expect(spy).toHaveBeenCalledWith({ queryKey: ['progress'] });
  });

  it('A03-AC-9: a completed lesson invalidates the cached courses', async () => {
    mockedComplete.mockResolvedValue({});
    const { client, spy, wrapper } = setup();
    client.setQueryData(['courses'], []);
    const { result } = await renderHook(() => useCompleteLesson(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync(payload);
    });
    await waitFor(() => expect(client.getQueryState(['courses'])?.isInvalidated).toBe(true));

    expect(spy).toHaveBeenCalledWith({ queryKey: ['courses'] });
  });

  it('A03-AC-9: a failed completion invalidates nothing', async () => {
    mockedComplete.mockRejectedValue(new Error('boom'));
    const { client, spy, wrapper } = setup();
    client.setQueryData(['progress'], {});
    client.setQueryData(['courses'], []);
    const { result } = await renderHook(() => useCompleteLesson(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync(payload).catch(() => undefined);
    });

    expect(spy).not.toHaveBeenCalled();
    expect(client.getQueryState(['progress'])?.isInvalidated).toBe(false);
  });
});
