import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProfileScreen from '../app/(tabs)/profile';
import { useAuthStore } from '@/state/authStore';
import { clearTokens } from '@/api/tokenStorage';
import type { User } from '@/types/api';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/hooks/useCourses', () => ({
  useCourses: jest.fn(() => ({ isLoading: false, isError: false, data: [] })),
}));
jest.mock('@/hooks/useProgress', () => ({
  useProgress: jest.fn(() => ({ isLoading: false, isError: false, data: undefined })),
}));

// No secure store: token clearing is a mock.
jest.mock('@/api/tokenStorage', () => ({
  ...jest.requireActual('@/api/tokenStorage'),
  saveTokens: jest.fn(),
  clearTokens: jest.fn(() => Promise.resolve()),
}));

describe('A07-AC-8 pin: Profile Log out', () => {
  it('A07-AC-8: pressing Log out signs the user out (tokens cleared, user dropped)', async () => {
    const user = { id: 'u1', email: 'ana@example.com' } as unknown as User;
    useAuthStore.setState({ status: 'authenticated', user, error: null });
    (clearTokens as jest.Mock).mockClear();

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <ProfileScreen />
      </QueryClientProvider>,
    );

    await fireEvent.press(screen.getByTestId('logout-button'));

    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
    expect(useAuthStore.getState().status).toBe('unauthenticated');
    expect(clearTokens).toHaveBeenCalledTimes(1);
  });
});
