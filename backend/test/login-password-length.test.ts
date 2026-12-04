import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { users, userStats } from "../src/db/schema.js";
import { hashPassword } from "../src/services/auth.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

// Pure passthrough: wraps the real Argon2 `verify` in a call counter (as the B05-AC-8 pin does).
const argonSpy = vi.hoisted(() => ({ verifyCalls: 0 }));
vi.mock("@node-rs/argon2", async (importOriginal) => {
  const real = await importOriginal<typeof import("@node-rs/argon2")>();
  return {
    ...real,
    verify: (...args: Parameters<typeof real.verify>) => {
      argonSpy.verifyCalls += 1;
      return real.verify(...args);
    },
  };
});

const INVALID = { error: "Invalid email or password" };

describe("login accepts any password length (B24)", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    dbHandle = await createTestDb();
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await dbHandle.close();
  });

  const register = (email: string, password: string) =>
    app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password } });
  const login = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: "/api/auth/login", payload });

  it("B24-AC-1: short password, registered email, is 401 with the plain body", async () => {
    expect((await register("short@example.com", "correct-password")).statusCode).toBe(200);
    const res = await login({ email: "short@example.com", password: "1234567" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(INVALID);
    expect(res.json()).not.toHaveProperty("issues");
    expect(res.body).not.toContain("Validation");
  });

  it("B24-AC-1: short password, unknown email, is 401 with the same body", async () => {
    const res = await login({ email: "nobody@example.com", password: "abc" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(INVALID);
    expect(res.json()).not.toHaveProperty("issues");
    expect(res.body).not.toContain("Validation");
  });

  it("B24-AC-1: a one-character password is 401 with the same body", async () => {
    await register("short@example.com", "correct-password");
    const res = await login({ email: "short@example.com", password: "x" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(INVALID);
  });

  it("B24-AC-1: a short and a long wrong password get the same status and body", async () => {
    await register("short@example.com", "correct-password");
    const short = await login({ email: "short@example.com", password: "1234567" });
    const long = await login({ email: "short@example.com", password: "totally-wrong-password" });
    expect(long.statusCode).toBe(401);
    expect(short.statusCode).toBe(long.statusCode);
    expect(short.body).toBe(long.body);
  });

  it("B24-AC-2: a 7-character login runs one Argon2 verify, for a registered and an unknown email", async () => {
    await register("short@example.com", "correct-password");

    argonSpy.verifyCalls = 0;
    const known = await login({ email: "short@example.com", password: "1234567" });
    expect(known.statusCode).toBe(401);
    expect(argonSpy.verifyCalls).toBe(1);

    argonSpy.verifyCalls = 0;
    const unknown = await login({ email: "nobody@example.com", password: "1234567" });
    expect(unknown.statusCode).toBe(401);
    expect(argonSpy.verifyCalls).toBe(1);
  });

  it("B24-AC-3: empty, missing, over-long password and malformed email are still 400", async () => {
    expect((await login({ email: "a@example.com", password: "" })).statusCode).toBe(400);
    expect((await login({ email: "a@example.com" })).statusCode).toBe(400);
    expect((await login({ email: "a@example.com", password: "a".repeat(257) })).statusCode).toBe(400);
    expect((await login({ email: "not-an-email", password: "12345678" })).statusCode).toBe(400);
  });

  it("B24-AC-4: a user whose stored password is short signs in with it", async () => {
    const id = "short-user-id";
    await dbHandle.db
      .insert(users)
      .values({ id, email: "shortpw@example.com", passwordHash: await hashPassword("short1") });
    await dbHandle.db.insert(userStats).values({ userId: id });

    const res = await login({ email: "shortpw@example.com", password: "short1" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(typeof body.accessToken).toBe("string");
    expect(typeof body.refreshToken).toBe("string");
  });

  it("B24-AC-5: register still answers a 7-character password 400 and creates no user", async () => {
    const res = await register("tiny@example.com", "1234567");
    expect(res.statusCode).toBe(400);
    const rows = await dbHandle.db.select().from(users).where(eq(users.email, "tiny@example.com"));
    expect(rows).toHaveLength(0);
  });
});
