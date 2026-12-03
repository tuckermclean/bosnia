import fs from 'fs';
import path from 'path';
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { useAuthStore } from '@/state/authStore';
import type { User } from '@/types/api';

// expo-router's matchers (`expo-router/testing-library` registers them) ship
// without types.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace jest {
    interface Matchers<R> {
      toHavePathname(pathname: string): R;
      toHavePathnameWithParams(pathname: string): R;
    }
  }
}

// --- Mocks, as in A09's auth-navigation test: no network, no secure store. ---

jest.mock('@/api', () => ({
  ...jest.requireActual('@/api'),
  authApi: {
    me: jest.fn(),
    login: jest.fn(),
    register: jest.fn(),
  },
}));

jest.mock('@/api/tokenStorage', () => ({
  ...jest.requireActual('@/api/tokenStorage'),
  saveTokens: jest.fn(),
  clearTokens: jest.fn(),
}));

jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve(true)),
  hide: jest.fn(),
  setOptions: jest.fn(),
}));

jest.mock('standard-navigation', () => ({
  createStandardNavigator: (NavigatorContent: unknown) => ({
    type: 'standard',
    version: 1,
    NavigatorContent,
  }),
}));

const { authApi } = require('@/api') as typeof import('@/api');
const mockMe = authApi.me as jest.Mock;

const user = { id: 'u1', email: 'ana@example.com' } as unknown as User;

function stub(label: string) {
  return function Stub() {
    return <Text>{label}</Text>;
  };
}

const ROUTES_DIR = path.resolve(__dirname, '../app');

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

// The URL of a route file: group segments dropped, a trailing `index` read as
// its folder.
function urlOf(file: string): string {
  const rel = path.relative(ROUTES_DIR, file).replace(/\.tsx?$/, '');
  const segments = rel.split(path.sep).filter((s) => !/^\(.*\)$/.test(s));
  if (segments[segments.length - 1] === 'index') segments.pop();
  return '/' + segments.join('/');
}

jest.setTimeout(30000);

describe('tutor call route', () => {
  it('A15-AC-1: no two route files under app/app/ resolve to the same URL', () => {
    const byUrl = new Map<string, string[]>();
    for (const file of routeFiles(ROUTES_DIR)) {
      if (/^_layout\.tsx?$/.test(path.basename(file))) continue;
      const url = urlOf(file);
      byUrl.set(url, [...(byUrl.get(url) ?? []), path.relative(ROUTES_DIR, file)]);
    }
    const collisions = [...byUrl.entries()]
      .filter(([, files]) => files.length > 1)
      .map(([url, files]) => `${url}: ${files.sort().join(', ')}`);
    expect(collisions).toEqual([]);
  });

  it('A15-AC-1: the call screen is app/app/tutor-call.tsx and app/app/tutor.tsx is gone', () => {
    expect(fs.existsSync(path.join(ROUTES_DIR, 'tutor-call.tsx'))).toBe(true);
    expect(fs.existsSync(path.join(ROUTES_DIR, 'tutor.tsx'))).toBe(false);
  });

  it('A15-AC-2: Start conversation on the real Tutor tab opens /tutor-call and shows the call screen', async () => {
    mockMe.mockResolvedValue(user);
    useAuthStore.setState({ status: 'idle', user: null, error: null });

    const app = renderRouter(
      {
        _layout: require('../app/_layout').default,
        index: require('../app/index').default,
        '(auth)/_layout': require('../app/(auth)/_layout').default,
        '(auth)/sign-in': require('../app/(auth)/sign-in').default,
        '(auth)/sign-up': require('../app/(auth)/sign-up').default,
        '(tabs)/_layout': require('../app/(tabs)/_layout').default,
        '(tabs)/home': stub('Learn stub'),
        '(tabs)/tutor': require('../app/(tabs)/tutor').default,
        '(tabs)/profile': stub('Profile stub'),
        'lesson/[id]': stub('Lesson stub'),
        'tutor-call': stub('Tutor call stub'),
      },
      { initialUrl: '/' },
    );
    await app;
    await waitFor(() => {
      expect(useAuthStore.getState().status).not.toMatch(/^(idle|hydrating)$/);
    });
    await waitFor(() => expect(app).toHavePathname('/home'));

    await fireEvent.press(screen.getByText('Tutor'));
    await waitFor(() => expect(screen.getByTestId('start-tutor-button')).toBeTruthy());

    await fireEvent.press(screen.getByTestId('start-tutor-button'));

    await waitFor(() => expect(app).toHavePathname('/tutor-call'));
    expect(screen.getByText('Tutor call stub')).toBeTruthy();
  });
});
