import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import * as appModule from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

// B19: rate limits on register, login and refresh keyed by client address.
// Each case builds its own app, so no counter carries over. `buildApp` and
// `serverOptions` are read through the module namespace so that a missing
// option or export fails its own cases instead of the whole file.

type BuildOptions = NonNullable<Parameters<typeof appModule.buildApp>[1]>;
type Limit = { max: number; timeWindowMs: number };

const MAX = 3;
const WINDOW_MS = 60_000;
const PASSWORD = "hunter2222";

const handles: DbHandle[] = [];
const apps: FastifyInstance[] = [];

afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
  for (const h of handles.splice(0)) await h.close();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function makeApp(options?: Record<string, unknown>): Promise<FastifyInstance> {
  const dbHandle = await createTestDb();
  handles.push(dbHandle);
  const app = appModule.buildApp(
    { db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() },
    options as BuildOptions | undefined,
  );
  apps.push(app);
  await app.ready();
  return app;
}

function limited(authRateLimit: Limit = { max: MAX, timeWindowMs: WINDOW_MS }, extra: Record<string, unknown> = {}) {
  return makeApp({ authRateLimit, ...extra });
}

function post(app: FastifyInstance, url: string, payload: unknown, remoteAddress: string, headers: Record<string, string> = {}) {
  return app.inject({ method: "POST", url, payload: payload as object, remoteAddress, headers });
}

const SETUP_ADDR = "192.0.2.250";
let counter = 0;
function email() {
  counter += 1;
  return `learner${counter}@example.com`;
}

/** Registers a user from a setup address (a different key than the one under test). */
async function registered(app: FastifyInstance) {
  const e = email();
  const r = await post(app, "/api/auth/register", { email: e, password: PASSWORD }, SETUP_ADDR);
  expect(r.statusCode).toBe(200);
  return e;
}

async function loginTokens(app: FastifyInstance, e: string, addr = SETUP_ADDR) {
  const r = await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr);
  expect(r.statusCode).toBe(200);
  return r.json() as { accessToken: string; refreshToken: string };
}

function expect429(res: { statusCode: number; json(): unknown; headers: Record<string, unknown> }, windowSeconds = WINDOW_MS / 1000) {
  expect(res.statusCode).toBe(429);
  expect(res.json()).toEqual({ error: "Too Many Requests" });
  const ra = String(res.headers["retry-after"]);
  expect(ra).toMatch(/^\d+$/);
  expect(Number(ra)).toBeGreaterThanOrEqual(1);
  expect(Number(ra)).toBeLessThanOrEqual(windowSeconds);
}

/** Sends `n` logins with the given address and headers; returns the status codes. */
async function logins(app: FastifyInstance, e: string, n: number, addr: string, headers: Record<string, string> = {}) {
  const codes: number[] = [];
  for (let i = 0; i < n; i += 1) {
    codes.push((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, headers)).statusCode);
  }
  return codes;
}

describe("The limit", () => {
  it("B19-AC-1: register answers max mixed requests as without a limit, then 429 with Retry-After", async () => {
    const app = await limited();
    const addr = "198.51.100.10";
    const e = email();
    expect((await post(app, "/api/auth/register", { email: e, password: PASSWORD }, addr)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/register", { email: e, password: PASSWORD }, addr)).statusCode).toBe(409);
    expect((await post(app, "/api/auth/register", { nope: true }, addr)).statusCode).toBe(400);
    expect429(await post(app, "/api/auth/register", { email: email(), password: PASSWORD }, addr));
  });

  it("B19-AC-1: login answers max mixed requests as without a limit, then 429 with Retry-After", async () => {
    const app = await limited();
    const e = await registered(app);
    const addr = "198.51.100.11";
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: "wrong-password" }, addr)).statusCode).toBe(401);
    expect((await post(app, "/api/auth/login", { email: e, password: "wrong-password" }, addr)).statusCode).toBe(401);
    expect429(await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr));
  });

  it("B19-AC-1: refresh answers max mixed requests as without a limit, then 429 with Retry-After", async () => {
    const app = await limited();
    const e = await registered(app);
    const { refreshToken } = await loginTokens(app, e);
    const addr = "198.51.100.12";
    expect((await post(app, "/api/auth/refresh", { refreshToken }, addr)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/refresh", { refreshToken: "unknown-token" }, addr)).statusCode).toBe(401);
    expect((await post(app, "/api/auth/refresh", { refreshToken: "unknown-token" }, addr)).statusCode).toBe(401);
    expect429(await post(app, "/api/auth/refresh", { refreshToken: "unknown-token" }, addr));
  });

  it("B19-AC-1: using up one route leaves the other two their own max", async () => {
    const app = await limited();
    const e = await registered(app);
    const addr = "198.51.100.13";
    expect(await logins(app, e, MAX, addr)).toEqual([200, 200, 200]);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr)).statusCode).toBe(429);
    for (let i = 0; i < MAX; i += 1) {
      const r = await post(app, "/api/auth/register", { email: email(), password: PASSWORD }, addr);
      expect(r.statusCode).toBe(200);
    }
    for (let i = 0; i < MAX; i += 1) {
      const r = await post(app, "/api/auth/refresh", { refreshToken: "unknown-token" }, addr);
      expect(r.statusCode).toBe(401);
    }
    expect((await post(app, "/api/auth/register", { email: email(), password: PASSWORD }, addr)).statusCode).toBe(429);
    expect((await post(app, "/api/auth/refresh", { refreshToken: "unknown-token" }, addr)).statusCode).toBe(429);
  });
});

describe("The window", () => {
  it("B19-AC-2: after the window has passed the next login is answered 200", async () => {
    const app = await limited({ max: 2, timeWindowMs: 1000 });
    const e = await registered(app);
    const addr = "198.51.100.20";
    expect(await logins(app, e, 2, addr)).toEqual([200, 200]);
    expect429(await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr), 1);
    await new Promise((r) => setTimeout(r, 1300));
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr)).statusCode).toBe(200);
  });
});

describe("Addresses", () => {
  it("B19-AC-3: after one address used up login, another address's login is answered 200", async () => {
    const app = await limited();
    const e = await registered(app);
    expect(await logins(app, e, MAX, "198.51.100.30")).toEqual([200, 200, 200]);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, "198.51.100.30")).statusCode).toBe(429);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, "198.51.100.31")).statusCode).toBe(200);
  });
});

describe("Trusted proxies", () => {
  const PROXY = "10.0.0.2";
  const xff = (v: string) => ({ "x-forwarded-for": v });

  it("B19-AC-4: from a trusted proxy, different X-Forwarded-For addresses are counted apart", async () => {
    const app = await limited(undefined, { trustProxy: ["10.0.0.0/8"] });
    const e = await registered(app);
    expect(await logins(app, e, MAX, PROXY, xff("198.51.100.1"))).toEqual([200, 200, 200]);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, xff("198.51.100.1"))).statusCode).toBe(429);
    expect(await logins(app, e, MAX, PROXY, xff("198.51.100.2"))).toEqual([200, 200, 200]);
  });

  it("B19-AC-4: from a trusted proxy the key is the rightmost untrusted address", async () => {
    const app = await limited(undefined, { trustProxy: ["10.0.0.0/8"] });
    const e = await registered(app);
    const a = xff("192.0.2.50, 198.51.100.1");
    const b = xff("192.0.2.99, 198.51.100.1");
    expect(await logins(app, e, 2, PROXY, a)).toEqual([200, 200]);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, b)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, a)).statusCode).toBe(429);
  });

  it("B19-AC-4: from an address that is not a proxy, X-Forwarded-For is ignored", async () => {
    const app = await limited(undefined, { trustProxy: ["10.0.0.0/8"] });
    const e = await registered(app);
    const addr = "203.0.113.5";
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, xff("198.51.100.1"))).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, xff("198.51.100.2"))).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, xff("198.51.100.3"))).statusCode).toBe(429);
  });

  it("B19-AC-4: with no trustProxy option, X-Forwarded-For is ignored even from 10.0.0.2", async () => {
    const app = await limited();
    const e = await registered(app);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, xff("198.51.100.1"))).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, xff("198.51.100.2"))).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY)).statusCode).toBe(200);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, PROXY, xff("198.51.100.4"))).statusCode).toBe(429);
  });
});

describe("Other routes", () => {
  it("B19-AC-5: with login used up, /health, /api/auth/me and /api/courses are never answered 429", async () => {
    const app = await limited();
    const e = await registered(app);
    const { accessToken } = await loginTokens(app, e);
    const addr = "198.51.100.40";
    expect(await logins(app, e, MAX, addr)).toEqual([200, 200, 200]);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr)).statusCode).toBe(429);
    const auth = { authorization: `Bearer ${accessToken}` };
    for (const [url, headers] of [
      ["/health", {}],
      ["/api/auth/me", auth],
      ["/api/courses", auth],
    ] as const) {
      for (let i = 0; i < MAX + 2; i += 1) {
        const r = await app.inject({ method: "GET", url, headers, remoteAddress: addr });
        expect(r.statusCode, `${url} request ${i + 1}`).toBe(200);
      }
    }
  });

  it("B19-AC-5: buildApp(deps) without options answers 3 x max logins with no 429", async () => {
    const app = await makeApp();
    const e = await registered(app);
    const codes = await logins(app, e, 3 * MAX, "198.51.100.41");
    expect(codes.filter((c) => c === 429)).toEqual([]);
    expect(codes.every((c) => c === 200)).toBe(true);
  });
});

describe("The server's options", () => {
  const serverOptions = (s: Record<string, unknown>) =>
    (appModule as unknown as { serverOptions: (s: unknown) => Record<string, unknown> }).serverOptions(s);
  const defaults = { AUTH_RATE_LIMIT_MAX: 10, AUTH_RATE_LIMIT_WINDOW_SECONDS: 60, TRUSTED_PROXIES: "uniquelocal" };

  it("B19-AC-6: serverOptions of the defaults is the logger, 10 per 60000 ms and uniquelocal", () => {
    expect(serverOptions(defaults)).toEqual({
      logger: appModule.SERVER_LOGGER,
      authRateLimit: { max: 10, timeWindowMs: 60000 },
      translateRateLimit: { max: 30, timeWindowMs: 60000 },
      trustProxy: ["uniquelocal"],
    });
  });

  it("B19-AC-6: TRUSTED_PROXIES none gives no trusted proxy", () => {
    const o = serverOptions({ ...defaults, TRUSTED_PROXIES: "none" });
    expect(o.trustProxy === undefined || (Array.isArray(o.trustProxy) && o.trustProxy.length === 0)).toBe(true);
    expect(o.authRateLimit).toEqual({ max: 10, timeWindowMs: 60000 });
  });

  it("B19-AC-6: a TRUSTED_PROXIES list is split on commas and trimmed", () => {
    expect(serverOptions({ ...defaults, TRUSTED_PROXIES: "10.1.2.3, 172.20.0.0/16" }).trustProxy).toEqual(["10.1.2.3", "172.20.0.0/16"]);
  });

  it("B19-AC-6: an app built with serverOptions of the defaults answers the 11th login with 429 and keys 172.18.0.3 by X-Forwarded-For", async () => {
    const opts = { ...serverOptions(defaults) };
    delete opts.logger; // keep the test output quiet
    const app = await makeApp(opts);
    const e = await registered(app);
    const addr = "172.18.0.3";
    const h = (v: string) => ({ "x-forwarded-for": v });
    expect(await logins(app, e, 10, addr, h("198.51.100.1"))).toEqual(Array(10).fill(200));
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, h("198.51.100.1"))).statusCode).toBe(429);
    expect((await post(app, "/api/auth/login", { email: e, password: PASSWORD }, addr, h("198.51.100.2"))).statusCode).toBe(200);
  });
});

describe("The settings", () => {
  const NAMES = ["AUTH_RATE_LIMIT_MAX", "AUTH_RATE_LIMIT_WINDOW_SECONDS", "TRUSTED_PROXIES"] as const;

  async function loadEnv(vars: Partial<Record<(typeof NAMES)[number], string | undefined>>) {
    const base: Record<string, string | undefined> = {
      DATABASE_URL: "",
      JWT_ACCESS_SECRET: "dev-access-secret-change-me",
      JWT_REFRESH_SECRET: "dev-refresh-secret-change-me",
      AUTO_SEED: undefined,
      PORT: undefined,
      AUTH_RATE_LIMIT_MAX: undefined,
      AUTH_RATE_LIMIT_WINDOW_SECONDS: undefined,
      TRUSTED_PROXIES: undefined,
    };
    for (const [k, v] of Object.entries({ ...base, ...vars })) vi.stubEnv(k, v);
    vi.resetModules();
    return (await import("../src/env.js")).env as unknown as Record<string, unknown>;
  }

  it("B19-AC-6: unset, the three settings take their defaults", async () => {
    const env = await loadEnv({});
    expect(env.AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(env.AUTH_RATE_LIMIT_WINDOW_SECONDS).toBe(60);
    expect(env.TRUSTED_PROXIES).toBe("uniquelocal");
  });

  it("B19-AC-6: empty settings (as copied from .env.example) take their defaults", async () => {
    const env = await loadEnv({ AUTH_RATE_LIMIT_MAX: "", AUTH_RATE_LIMIT_WINDOW_SECONDS: "", TRUSTED_PROXIES: "" });
    expect(env.AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(env.AUTH_RATE_LIMIT_WINDOW_SECONDS).toBe(60);
    expect(env.TRUSTED_PROXIES).toBe("uniquelocal");
  });

  it("B19-AC-6: AUTH_RATE_LIMIT_MAX=25 and AUTH_RATE_LIMIT_WINDOW_SECONDS=120 are read as numbers", async () => {
    const env = await loadEnv({ AUTH_RATE_LIMIT_MAX: "25", AUTH_RATE_LIMIT_WINDOW_SECONDS: "120" });
    expect(env.AUTH_RATE_LIMIT_MAX).toBe(25);
    expect(env.AUTH_RATE_LIMIT_WINDOW_SECONDS).toBe(120);
  });

  for (const bad of ["0", "-1", "1.5", "ten"]) {
    it(`B19-AC-6: AUTH_RATE_LIMIT_MAX=${bad} stops the boot with an error naming the setting`, async () => {
      await expect(loadEnv({ AUTH_RATE_LIMIT_MAX: bad })).rejects.toThrow(/AUTH_RATE_LIMIT_MAX/);
    });
  }

  it("B19-AC-6: AUTH_RATE_LIMIT_WINDOW_SECONDS=0 stops the boot with an error naming the setting", async () => {
    await expect(loadEnv({ AUTH_RATE_LIMIT_WINDOW_SECONDS: "0" })).rejects.toThrow(/AUTH_RATE_LIMIT_WINDOW_SECONDS/);
  });
});

describe("The docs", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const files = {
    ".env.example": "../../.env.example",
    "compose/.env.example": "../../compose/.env.example",
    "README.md": "../../README.md",
    "DEPLOY.md": "../../DEPLOY.md",
  };
  for (const [name, path] of Object.entries(files)) {
    it(`B19-AC-7: ${name} names the three settings`, () => {
      const text = read(path);
      for (const key of ["AUTH_RATE_LIMIT_MAX", "AUTH_RATE_LIMIT_WINDOW_SECONDS", "TRUSTED_PROXIES"]) {
        expect(text, `${name} names ${key}`).toContain(key);
      }
    });
  }

  it("B19-AC-7: FOLLOWUPS.md no longer contains 'No auth rate-limiting yet'", () => {
    expect(read("../../FOLLOWUPS.md")).not.toContain("No auth rate-limiting yet");
  });

  it("B19-AC-7: the README no longer says register, login and refresh have no rate limit", () => {
    const text = read("../../README.md").replace(/\s+/g, " ");
    expect(text).not.toMatch(/have no rate[- ]limit/i);
    expect(text).not.toMatch(/\bno rate[- ]limit/i);
  });
});
