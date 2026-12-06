import * as fs from 'fs';
import * as path from 'path';
import Fastify, { type FastifyInstance } from 'fastify';
import { api, apiRequest, authApi, progressApi, sessionsApi, tutorApi } from '@/api';

// --- Only the secure store is mocked: an in-memory map. -----------------------
// `@/api/tokenStorage`, `@/api/client` (doFetch included) and `@/api/config` are
// the app's real code.
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => (mockStore.has(key) ? mockStore.get(key)! : null)),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

// `cookie` 2.x (a dependency of Fastify's `inject`, light-my-request) ships ESM
// only, which jest does not transform. `inject` uses it solely to serialise the
// `cookies` option, which this test never sets, so a stub stands in for it.
jest.mock('cookie', () => ({ stringifySetCookie: () => '' }));

interface Seen {
  contentType: string | null;
  body: unknown;
  authorization: string | null;
}

const PROBE = '/probe';
const OLD_ACCESS = 'old-access';
const NEW_ACCESS = 'new-access';

let app: FastifyInstance;
let realFetch: typeof fetch;
let seenLog: Seen[];
let refreshCalls: number;
let rejectOldAccess: boolean;

function seen(req: {
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}): Seen {
  const ct = req.headers['content-type'];
  const auth = req.headers.authorization;
  const body = req.body;
  const empty = body === undefined || body === null || body === '';
  return {
    contentType: typeof ct === 'string' ? ct : null,
    body: empty ? null : body,
    authorization: typeof auth === 'string' ? auth : null,
  };
}

beforeAll(async () => {
  app = Fastify(); // default content-type parsers: none added, none removed

  const echo = async (
    req: { headers: Record<string, string | string[] | undefined>; body?: unknown },
    reply: { code: (n: number) => unknown },
  ) => {
    const s = seen(req);
    seenLog.push(s);
    if (rejectOldAccess && s.authorization === `Bearer ${OLD_ACCESS}`) {
      reply.code(401);
      return { error: 'Unauthorized' };
    }
    return s;
  };

  app.post('/api/sessions/:id/complete', echo);
  app.post('/api/sessions/:id/answers', echo);
  app.post('/api/progress/lesson-complete', echo);
  app.post('/api/tutor/session', echo);
  app.post('/api/auth/login', echo);
  app.post('/api/auth/refresh', async (req) => {
    refreshCalls += 1;
    seenLog.push(seen(req));
    return {
      accessToken: NEW_ACCESS,
      refreshToken: 'new-refresh',
      user: { id: 'u1', email: 'ana@example.com' },
    };
  });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    app.route({ method, url: `/api${PROBE}`, handler: echo });
  }
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  realFetch = globalThis.fetch;
  mockStore.clear();
  mockStore.set('ljiljan.accessToken', OLD_ACCESS);
  mockStore.set('ljiljan.refreshToken', 'old-refresh');
  seenLog = [];
  refreshCalls = 0;
  rejectOldAccess = false;

  // The test's fetch hands the URL's path and query, the method, the headers and
  // the body of each call, unchanged, to the instance's `inject`.
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: init?.headers as Record<string, string> | undefined,
      payload: init?.body as string | undefined,
    });
    return {
      status: res.statusCode,
      ok: res.statusCode >= 200 && res.statusCode < 300,
      text: async () => res.body,
      json: async () => JSON.parse(res.body),
    } as unknown as Response;
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const bearer = `Bearer ${OLD_ACCESS}`;

describe('bodiless requests carry no Content-Type (real client, real Fastify)', () => {
  it('A27-AC-1: sessionsApi.complete resolves with the route reply; no content type, no body, bearer token', async () => {
    const reply = await sessionsApi.complete('s1');
    expect(reply).toEqual({ contentType: null, body: null, authorization: bearer });
    expect(seenLog).toEqual([{ contentType: null, body: null, authorization: bearer }]);
  });

  it('A27-AC-2: api.post without a body sends no content type and no body', async () => {
    await expect(api.post(PROBE)).resolves.toEqual({
      contentType: null,
      body: null,
      authorization: bearer,
    });
  });

  it('A27-AC-2: api.put without a body sends no content type and no body', async () => {
    await expect(api.put(PROBE)).resolves.toEqual({
      contentType: null,
      body: null,
      authorization: bearer,
    });
  });

  it('A27-AC-2: api.patch without a body sends no content type and no body', async () => {
    await expect(api.patch(PROBE)).resolves.toEqual({
      contentType: null,
      body: null,
      authorization: bearer,
    });
  });

  it('A27-AC-2: api.del sends no content type and no body', async () => {
    await expect(api.del(PROBE)).resolves.toEqual({
      contentType: null,
      body: null,
      authorization: bearer,
    });
  });

  it("A27-AC-2: apiRequest(path, { method: 'POST' }) sends no content type and no body", async () => {
    await expect(apiRequest(PROBE, { method: 'POST' })).resolves.toEqual({
      contentType: null,
      body: null,
      authorization: bearer,
    });
  });

  it('A27-AC-3: a bodiless sessionsApi.complete answered 401 refreshes once and retries with the new token and no content type', async () => {
    rejectOldAccess = true;
    const reply = await sessionsApi.complete('s1');
    expect(refreshCalls).toBe(1);
    expect(reply).toEqual({
      contentType: null,
      body: null,
      authorization: `Bearer ${NEW_ACCESS}`,
    });
    // first attempt (old token, 401), the refresh, then the retry
    expect(seenLog).toHaveLength(3);
    expect(seenLog[0].authorization).toBe(bearer);
    expect(seenLog[0].contentType).toBeNull();
    expect(seenLog[2]).toEqual({
      contentType: null,
      body: null,
      authorization: `Bearer ${NEW_ACCESS}`,
    });
  });

  describe('bodies are unchanged', () => {
    const json = 'application/json';

    it('A27-AC-4: sessionsApi.answer sends application/json and its body', async () => {
      const answer = { itemId: 'i1', answer: 'zdravo' } as never;
      const reply = (await sessionsApi.answer('s1', answer)) as unknown as Seen;
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual(answer);
    });

    it('A27-AC-4: progressApi.completeLesson sends application/json and its body', async () => {
      const payload = { skillId: 'sk1', lessonIndex: 0, correct: 3, total: 4 } as never;
      const reply = (await progressApi.completeLesson(payload)) as unknown as Seen;
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual(payload);
    });

    it('A27-AC-4: tutorApi.startTutorSession() sends application/json and {}', async () => {
      const reply = (await tutorApi.startTutorSession()) as unknown as Seen;
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual({});
    });

    it('A27-AC-4: authApi.login sends application/json and the credentials', async () => {
      const credentials = { email: 'ana@example.com', password: 'secret-pw' };
      const reply = (await authApi.login(credentials)) as unknown as Seen;
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual(credentials);
    });

    it('A27-AC-4: api.post(path, {}) sends application/json and {}', async () => {
      const reply = await api.post<Seen>(PROBE, {});
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual({});
    });

    it('A27-AC-4: api.put(path, { a: 1 }) sends application/json and the body', async () => {
      const reply = await api.put<Seen>(PROBE, { a: 1 });
      expect(reply.contentType).toBe(json);
      expect(reply.body).toEqual({ a: 1 });
    });
  });

  describe('every bodiless call in app/src/api/ is covered', () => {
    // Each function that sends POST/PUT/PATCH/DELETE without a body, run through
    // the instance as in A27-AC-1. Add a row when one is added to app/src/api/.
    const bodiless: Array<[string, string, () => Promise<unknown>]> = [
      ['sessions.ts', 'complete', () => sessionsApi.complete('s1')],
    ];

    it.each(bodiless)(
      'A27-AC-5: %s %s resolves with the route reply; no content type, no body',
      async (_file, _name, call) => {
        const reply = await call();
        expect(reply).toEqual({ contentType: null, body: null, authorization: bearer });
      },
    );

    it('A27-AC-5: the table lists exactly the bodiless api.post/put/patch/del calls in app/src/api/', () => {
      const dir = path.join(__dirname, '..', 'src', 'api');
      const found: string[] = [];
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.ts') || file === 'client.ts') continue;
        const source = fs.readFileSync(path.join(dir, file), 'utf8');
        const re = /api\.(post|put|patch|del)(?:<[^>(]*>)?\(([^)]*)\)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(source))) {
          const bodyless = m[1] === 'del' || !m[2].includes(',');
          if (!bodyless) continue;
          const before = source.slice(0, m.index);
          const fn = [...before.matchAll(/export (?:async )?function (\w+)/g)].pop()?.[1];
          found.push(`${file} ${fn}`);
        }
      }
      expect(found.sort()).toEqual(bodiless.map(([f, n]) => `${f} ${n}`).sort());
    });
  });
});
