import { NetworkError, progressApi } from '@/api';

// No `fetch` mock and no `@/api` mock: the global `fetch` is whatever the jest
// setup file installed. Only the secure store is faked, so the client reads no token.
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const ANSWER_URL = 'http://localhost:3000/api/progress/answer';
const COURSES_URL = 'http://localhost:3000/api/courses';

const originalFetch = globalThis.fetch;

function okResponse(): Response {
  return {
    ok: true,
    status: 200,
    text: async () => '{}',
    json: async () => ({}),
  } as unknown as Response;
}

afterEach(() => {
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
});

describe('fetch stub', () => {
  it('A24-AC-1: rejects with an Error naming a string URL', async () => {
    const p = globalThis.fetch(ANSWER_URL, { method: 'POST' });
    await expect(p).rejects.toBeInstanceOf(Error);
    await expect(p).rejects.toThrow(ANSWER_URL);
  });

  it('A24-AC-1: rejects with an Error naming a URL object', async () => {
    const p = globalThis.fetch(new URL(COURSES_URL));
    await expect(p).rejects.toBeInstanceOf(Error);
    await expect(p).rejects.toThrow(COURSES_URL);
  });

  it('A24-AC-1: still rejects with the stub error after jest.resetAllMocks()', async () => {
    jest.resetAllMocks();
    await expect(globalThis.fetch(ANSWER_URL)).rejects.toThrow(ANSWER_URL);
  });

  it('A24-AC-2: progressApi.recordAnswer rejects with a NetworkError caused by the stub error', async () => {
    let caught: unknown;
    try {
      await progressApi.recordAnswer({ exerciseId: 'e1', correct: true } as never);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(NetworkError);
    const cause = (caught as NetworkError).cause;
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toContain('/api/progress/answer');
  });

  it('A24-AC-3: an assigned globalThis.fetch mock answers in place of the stub', async () => {
    const res = okResponse();
    globalThis.fetch = jest.fn().mockResolvedValue(res);
    await expect(globalThis.fetch(ANSWER_URL)).resolves.toBe(res);
  });

  it('A24-AC-3: a spyOn mock answers, and the stub answers again after mockRestore()', async () => {
    const res = okResponse();
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(res);
    await expect(globalThis.fetch(ANSWER_URL)).resolves.toBe(res);
    spy.mockRestore();
    await expect(globalThis.fetch(ANSWER_URL)).rejects.toThrow(ANSWER_URL);
  });

  it('A24-AC-4: app/package.json keeps the jest-expo preset and lists the setup file', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkg = require('../package.json') as {
      jest: { preset: string; setupFiles?: string[] };
    };
    expect(pkg.jest.preset).toBe('jest-expo');
    expect(pkg.jest.setupFiles).toContain('<rootDir>/jest.setup.ts');
  });
});
