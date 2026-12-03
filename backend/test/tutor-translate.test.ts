import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import * as appModule from "../src/app.js";
import * as groqModule from "../src/services/groq.js";
import { FeatureUnavailableError } from "../src/unavailable.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { fakeTranscriber, fakeMinter, fakeTranslator } from "./helpers.js";

// B21: POST /api/tutor/translate. No key, no network: groq-sdk is replaced by a
// recorder, so a call that reaches it is counted. `buildApp`, `serverOptions` and
// `createGroqTranslator` are read through module namespaces so that a missing
// export or option fails its own cases instead of the whole file.

const sdk = vi.hoisted(() => ({ groqCalls: 0, chatBodies: [] as unknown[] }));

vi.mock("groq-sdk", () => ({
  default: class FakeGroq {
    audio = { transcriptions: { create: async () => ({ text: "recorded" }) } };
    chat = {
      completions: {
        create: async (body: unknown) => {
          sdk.groqCalls++;
          sdk.chatBodies.push(body);
          return { choices: [{ message: { content: " recorded translation " } }] };
        },
      },
    };
  },
  toFile: async (bytes: unknown) => bytes,
}));

type Translator = { translate(text: string): Promise<string> };
type Limit = { max: number; timeWindowMs: number };

const URL_PATH = "/api/tutor/translate";
const PASSWORD = "hunter2222";
const MAX = 3;

const handles: DbHandle[] = [];
const apps: FastifyInstance[] = [];

afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
  for (const h of handles.splice(0)) await h.close();
  vi.unstubAllEnvs();
  vi.resetModules();
  sdk.groqCalls = 0;
  sdk.chatBodies = [];
});

async function makeApp(
  translator: Translator | undefined,
  options?: Record<string, unknown>,
): Promise<FastifyInstance> {
  const dbHandle = await createTestDb();
  handles.push(dbHandle);
  const deps = { db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter(), ...(translator ? { translator } : {}) };
  const app = (appModule.buildApp as unknown as (d: unknown, o?: unknown) => FastifyInstance)(deps, options);
  apps.push(app);
  await app.ready();
  return app;
}

let counter = 0;
async function signUp(app: FastifyInstance): Promise<string> {
  counter += 1;
  const r = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `b21-learner${counter}@example.com`, password: PASSWORD },
  });
  expect(r.statusCode).toBe(200);
  return r.json().accessToken as string;
}

function translate(app: FastifyInstance, token: string | undefined, payload: unknown = { text: "Kako se zoveš?" }) {
  return app.inject({
    method: "POST",
    url: URL_PATH,
    payload: payload as object,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

const limit = (max = MAX, timeWindowMs = 60_000): Record<string, Limit> => ({ translateRateLimit: { max, timeWindowMs } });

describe("Translate", () => {
  it("B21-AC-1: a signed-in translate answers 200 {translation} from the translator, which got the trimmed text", async () => {
    const fake = fakeTranslator("What's your name?");
    const app = await makeApp(fake);
    const token = await signUp(app);
    const res = await translate(app, token, { text: "  Kako se zoveš?  " });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ translation: "What's your name?" });
    expect(fake.calls).toEqual(["Kako se zoveš?"]);
  });

  it("B21-AC-1: a text of exactly 500 characters is accepted", async () => {
    const fake = fakeTranslator("ok");
    const app = await makeApp(fake);
    const token = await signUp(app);
    const res = await translate(app, token, { text: "a".repeat(500) });
    expect(res.statusCode).toBe(200);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("Auth", () => {
  it("B21-AC-1: without a token the answer is 401 and the translator is not called", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake);
    const res = await translate(app, undefined);
    expect(res.statusCode).toBe(401);
    expect(fake.calls).toEqual([]);
  });
});

describe("Body", () => {
  const bodies: Array<[string, unknown]> = [
    ["no text", {}],
    ["an empty text", { text: "" }],
    ["a whitespace text", { text: "   \n " }],
    ["a number text", { text: 5 }],
    ["an array text", { text: ["Kako"] }],
    ["501 characters", { text: "a".repeat(501) }],
  ];
  for (const [name, payload] of bodies) {
    it(`B21-AC-1: ${name} is a 400 and the translator is not called`, async () => {
      const fake = fakeTranslator();
      const app = await makeApp(fake);
      const token = await signUp(app);
      const res = await translate(app, token, payload);
      expect(res.statusCode).toBe(400);
      expect(fake.calls).toEqual([]);
    });
  }
});

describe("Limit", () => {
  function expect429(res: { statusCode: number; headers: Record<string, unknown> }, windowSeconds = 60) {
    expect(res.statusCode).toBe(429);
    const ra = String(res.headers["retry-after"]);
    expect(ra).toMatch(/^\d+$/);
    expect(Number(ra)).toBeGreaterThanOrEqual(1);
    expect(Number(ra)).toBeLessThanOrEqual(windowSeconds);
  }

  it("B21-AC-2: the max+1th translation of a user is a 429 with Retry-After and no translator call", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake, limit());
    const token = await signUp(app);
    for (let i = 0; i < MAX; i += 1) expect((await translate(app, token)).statusCode).toBe(200);
    expect429(await translate(app, token));
    expect(fake.calls).toHaveLength(MAX);
  });

  it("B21-AC-2: another user is not limited when the first is", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake, limit());
    const a = await signUp(app);
    const b = await signUp(app);
    for (let i = 0; i < MAX; i += 1) await translate(app, a);
    expect((await translate(app, a)).statusCode).toBe(429);
    expect((await translate(app, b)).statusCode).toBe(200);
  });

  it("B21-AC-2: requests without a token are 401 and use none of the count", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake, limit());
    const token = await signUp(app);
    for (let i = 0; i < MAX + 2; i += 1) expect((await translate(app, undefined)).statusCode).toBe(401);
    for (let i = 0; i < MAX; i += 1) expect((await translate(app, token)).statusCode).toBe(200);
    expect((await translate(app, token)).statusCode).toBe(429);
  });

  it("B21-AC-2: after the window the user gets a 200 again", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake, limit(2, 1000));
    const token = await signUp(app);
    expect((await translate(app, token)).statusCode).toBe(200);
    expect((await translate(app, token)).statusCode).toBe(200);
    expect429(await translate(app, token), 1);
    await new Promise((r) => setTimeout(r, 1300));
    expect((await translate(app, token)).statusCode).toBe(200);
  });

  it("B21-AC-2: buildApp(deps) without options answers 35 translations of one user with no 429", async () => {
    const fake = fakeTranslator();
    const app = await makeApp(fake);
    const token = await signUp(app);
    const codes: number[] = [];
    for (let i = 0; i < 35; i += 1) codes.push((await translate(app, token)).statusCode);
    expect(codes.every((c) => c === 200)).toBe(true);
  });

  const defaults = { AUTH_RATE_LIMIT_MAX: 10, AUTH_RATE_LIMIT_WINDOW_SECONDS: 60, TRUSTED_PROXIES: "uniquelocal" };

  it("B21-AC-2: serverOptions of the default settings limits translate to 30 per 60000 ms", () => {
    const o = (appModule as unknown as { serverOptions: (s: unknown) => Record<string, unknown> }).serverOptions(defaults);
    expect(o.translateRateLimit).toEqual({ max: 30, timeWindowMs: 60000 });
    expect(o.authRateLimit).toEqual({ max: 10, timeWindowMs: 60000 });
  });

  it("B21-AC-2: an app built with serverOptions answers the 31st translation of a user with 429", async () => {
    const opts = {
      ...(appModule as unknown as { serverOptions: (s: unknown) => Record<string, unknown> }).serverOptions(defaults),
    };
    delete opts.logger;
    const fake = fakeTranslator();
    const app = await makeApp(fake, opts);
    const token = await signUp(app);
    for (let i = 0; i < 30; i += 1) expect((await translate(app, token)).statusCode).toBe(200);
    expect((await translate(app, token)).statusCode).toBe(429);
    expect(fake.calls).toHaveLength(30);
  });
});

describe("Failures", () => {
  it("B21-AC-3: a translator that throws is a 502 \"translation failed\"", async () => {
    const app = await makeApp(fakeTranslator(new Error("provider down")));
    const token = await signUp(app);
    const res = await translate(app, token);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "translation failed" });
  });

  it("B21-AC-3: an empty translation is a 502", async () => {
    const app = await makeApp(fakeTranslator(""));
    const token = await signUp(app);
    const res = await translate(app, token);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "translation failed" });
  });

  it("B21-AC-3: an app without a translator answers 503 \"translation is unavailable\" naming no setting", async () => {
    const app = await makeApp(undefined);
    const token = await signUp(app);
    const res = await translate(app, token);
    expect(res.statusCode).toBe(503);
    const error = String(res.json().error);
    expect(error).toContain("translation is unavailable");
    expect(error).not.toMatch(/GROQ|_KEY|_MODEL/);
  });
});

describe("No key", () => {
  const create = (key: string, model?: string): Translator =>
    (groqModule as unknown as { createGroqTranslator: (k: string, m?: string) => Translator }).createGroqTranslator(key, model);

  it("B21-AC-3: createGroqTranslator(\"\") does not throw", () => {
    expect(() => create("")).not.toThrow();
  });

  it("B21-AC-3: its translate rejects with FeatureUnavailableError naming GROQ_API_KEY, without a network call", async () => {
    const t = create("");
    const err = await t.translate("Kako se zoveš?").then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FeatureUnavailableError);
    expect((err as FeatureUnavailableError).missingKeys).toEqual(["GROQ_API_KEY"]);
    expect(sdk.groqCalls).toBe(0);
  });

  it("B21-AC-3: an app with translator createGroqTranslator(\"\") builds and answers a signed-in translate with 503, naming no setting", async () => {
    const app = await makeApp(create(""));
    const token = await signUp(app);
    const res = await translate(app, token);
    expect(res.statusCode).toBe(503);
    const error = String(res.json().error);
    expect(error).toContain("translation is unavailable");
    expect(error).not.toMatch(/GROQ|_KEY|_MODEL/);
    expect(sdk.groqCalls).toBe(0);
  });

  it("B21-AC-4: with a key, the real translator asks the configured model and answers the trimmed content", async () => {
    const t = create("sentinel-key", "test/model-x");
    expect(await t.translate("Kako se zoveš?")).toBe("recorded translation");
    expect(sdk.groqCalls).toBe(1);
    expect((sdk.chatBodies[0] as { model?: string }).model).toBe("test/model-x");
  });
});

describe("Settings", () => {
  async function loadEnv(model: string | undefined) {
    const base: Record<string, string | undefined> = {
      DATABASE_URL: "",
      JWT_ACCESS_SECRET: "dev-access-secret-change-me",
      JWT_REFRESH_SECRET: "dev-refresh-secret-change-me",
      AUTO_SEED: undefined,
      PORT: undefined,
      GROQ_TRANSLATE_MODEL: model,
    };
    for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v);
    vi.resetModules();
    return (await import("../src/env.js")).env as unknown as Record<string, unknown>;
  }

  it("B21-AC-4: unset, GROQ_TRANSLATE_MODEL is openai/gpt-oss-120b", async () => {
    expect((await loadEnv(undefined)).GROQ_TRANSLATE_MODEL).toBe("openai/gpt-oss-120b");
  });

  it("B21-AC-4: an empty GROQ_TRANSLATE_MODEL (as copied from .env.example) is the default", async () => {
    expect((await loadEnv("")).GROQ_TRANSLATE_MODEL).toBe("openai/gpt-oss-120b");
  });

  it("B21-AC-4: GROQ_TRANSLATE_MODEL is read from the environment", async () => {
    expect((await loadEnv("vendor/other-model")).GROQ_TRANSLATE_MODEL).toBe("vendor/other-model");
  });
});
