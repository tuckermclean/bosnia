import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProfileScreen from '../../../../app/(tabs)/profile';
import { useAuthStore } from '@/state/authStore';
import { clearTokens } from '@/api/tokenStorage';

// A18 pins A07-AC-8 before the lesson voice change: Profile's "Log out" signs
// the user out. No app code changes: this passes today.

jest.mock('@/hooks/useProgress', () => ({
  useProgress: () => ({ isLoading: false, data: { stats: { xp: 10, streak: 2, hearts: 4 } } }),
}));

jest.mock('@/hooks/useCourses', () => ({
  useCourses: jest.fn(() => ({ isLoading: false, isError: false, data: [] })),
}));

jest.mock('@/api/tokenStorage', () => ({
  clearTokens: jest.fn(async () => undefined),
  saveTokens: jest.fn(async () => undefined),
}));

describe('Profile (pinned A07)', () => {
  it('Log out signs the user out and clears the tokens (A07-AC-8)', async () => {
    useAuthStore.setState({
      status: 'authenticated',
      user: { id: 'u1', email: 'a@b.test' } as never,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <ProfileScreen />
      </QueryClientProvider>,
    );

    await fireEvent.press(screen.getByText('Log out'));

    await waitFor(() => expect(useAuthStore.getState().status).toBe('unauthenticated'));
    expect(useAuthStore.getState().user).toBeNull();
    expect(clearTokens).toHaveBeenCalledTimes(1);
  });
});
