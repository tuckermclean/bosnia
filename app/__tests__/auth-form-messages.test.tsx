import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { useAuthStore } from '@/state/authStore';

// --- Mocks: no network, no real secure store (set up as web-auth.test.tsx is). ---
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

// `standard-navigation` ships untranspiled ESM that jest's transform ignore list skips.
jest.mock('standard-navigation', () => ({
  createStandardNavigator: (NavigatorContent: unknown) => ({
    type: 'standard',
    version: 1,
    NavigatorContent,
  }),
}));

const SecureStore = require('expo-secure-store') as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

let fetchMock: jest.Mock;

function renderAuth(initialUrl: '/sign-in' | '/sign-up') {
  return renderRouter(
    {
      '(auth)/sign-in': require('../app/(auth)/sign-in').default,
      '(auth)/sign-up': require('../app/(auth)/sign-up').default,
    },
    { initialUrl },
  );
}

async function submit(screenName: 'sign-in' | 'sign-up', status: number, body: unknown) {
  fetchMock.mockResolvedValue(jsonResponse(status, body));
  await renderAuth(`/${screenName}`);
  await fireEvent.changeText(screen.getByTestId('email-input'), 'ana@example.com');
  await fireEvent.changeText(screen.getByTestId('password-input'), 'secret-pass');
  await fireEvent.press(screen.getByTestId(`${screenName}-button`));
}

const CHECK = 'Check your email and password.';
const EMAIL = "That email address isn't valid.";
const SHORT = 'The password needs at least 8 characters.';
const LONG = 'The password can have at most 256 characters.';

const issue = (path: string[], code: string) => ({ code, path, message: 'x' });
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

beforeEach(() => {
  SecureStore.getItemAsync.mockReset().mockResolvedValue(null);
  SecureStore.setItemAsync.mockReset().mockResolvedValue(undefined);
  SecureStore.deleteItemAsync.mockReset().mockResolvedValue(undefined);
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  useAuthStore.setState({ status: 'unauthenticated', user: null, error: null });
});

// The first case loads and transforms the real route files, which is slow on a cold jest cache.
jest.setTimeout(30000);

describe('A21: sign in', () => {
  it('a 400 with issues shows the check sentence and no Validation error (A21-AC-1)', async () => {
    await submit('sign-in', 400, {
      error: 'Validation error',
      issues: [issue(['password'], 'too_small')],
    });
    expect(await screen.findByText(CHECK)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 without issues shows the check sentence and no Validation error (A21-AC-1)', async () => {
    await submit('sign-in', 400, { error: 'Validation error' });
    expect(await screen.findByText(CHECK)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 401 still shows its own message (A21-AC-3)', async () => {
    await submit('sign-in', 401, { error: 'Invalid email or password' });
    expect(await screen.findByText('Invalid email or password')).toBeTruthy();
  });

  it('a 429 still shows its own message (A21-AC-3)', async () => {
    await submit('sign-in', 429, { error: 'Too Many Requests' });
    expect(await screen.findByText('Too Many Requests')).toBeTruthy();
  });
});

describe('A21: sign up', () => {
  it('a 400 on the email shows the email sentence and no Validation error (A21-AC-2)', async () => {
    await submit('sign-up', 400, {
      error: 'Validation error',
      issues: [issue(['email'], 'invalid_format')],
    });
    expect(await screen.findByText(EMAIL)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 on a short password shows the short-password sentence (A21-AC-2)', async () => {
    await submit('sign-up', 400, {
      error: 'Validation error',
      issues: [issue(['password'], 'too_small')],
    });
    expect(await screen.findByText(SHORT)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 on a long password shows the long-password sentence (A21-AC-2)', async () => {
    await submit('sign-up', 400, {
      error: 'Validation error',
      issues: [issue(['password'], 'too_big')],
    });
    expect(await screen.findByText(LONG)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 on both shows one text, the email sentence before the password sentence (A21-AC-2)', async () => {
    await submit('sign-up', 400, {
      error: 'Validation error',
      issues: [issue(['email'], 'invalid_format'), issue(['password'], 'too_small')],
    });
    const both = await screen.findByText(new RegExp(`${escapeRe(EMAIL)}.*${escapeRe(SHORT)}`));
    expect(both).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 without issues shows the check sentence (A21-AC-2)', async () => {
    await submit('sign-up', 400, { error: 'Validation error' });
    expect(await screen.findByText(CHECK)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 400 with an issue on another field shows the check sentence (A21-AC-2)', async () => {
    await submit('sign-up', 400, {
      error: 'Validation error',
      issues: [issue(['name'], 'too_small')],
    });
    expect(await screen.findByText(CHECK)).toBeTruthy();
    expect(screen.queryByText(/Validation error/)).toBeNull();
  });

  it('a 409 still shows its own message (A21-AC-3)', async () => {
    await submit('sign-up', 409, { error: 'Email already registered' });
    expect(await screen.findByText('Email already registered')).toBeTruthy();
  });
});
