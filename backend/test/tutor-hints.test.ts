import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { tutorSessions } from "../src/db/schema.js";
import { createLiveKitMinter } from "../src/services/livekit.js";
import { fakeTranscriber, fakeMinter, type FakeMinterCall } from "./helpers.js";

const lk = vi.hoisted(() => ({ createRoom: vi.fn(), updateRoomMetadata: vi.fn() }));

vi.mock("livekit-server-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("livekit-server-sdk")>();
  class RoomServiceClient {
    createRoom = lk.createRoom;
    updateRoomMetadata = lk.updateRoomMetadata;
  }
  return { ...actual, RoomServiceClient };
});

describe("tutor session hints", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;
  let minterCalls: FakeMinterCall[];

  beforeEach(async () => {
    dbHandle = await createTestDb();
    const minter = fakeMinter({ token: "fixed-token", url: "wss://example.livekit.cloud" });
    minterCalls = minter.calls;
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function registerUser() {
    const register = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "t@example.com", password: "password1" },
    });
    return register.json().accessToken as string;
  }

  async function post(payload: Record<string, unknown>) {
    const accessToken = await registerUser();
    return app.inject({
      method: "POST",
      url: "/api/tutor/session",
      headers: { authorization: `Bearer ${accessToken}` },
      payload,
    });
  }

  it("B20-AC-1: hints true is put in the metadata next to the level", async () => {
    const res = await post({ level: "A1", hints: true });
    expect(res.statusCode).toBe(200);
    expect(minterCalls).toHaveLength(1);
    expect(minterCalls[0]?.metadata).toEqual({ level: "A1", hints: true });
  });

  it("B20-AC-1: hints false is put in the metadata next to the level", async () => {
    const res = await post({ level: "A1", hints: false });
    expect(res.statusCode).toBe(200);
    expect(minterCalls).toHaveLength(1);
    expect(minterCalls[0]?.metadata).toEqual({ level: "A1", hints: false });
  });

  it("B20-AC-1: hints with a level and a scenario puts all three in the metadata", async () => {
    const res = await post({ level: "A2", scenario: "cafe", hints: true });
    expect(res.statusCode).toBe(200);
    expect(minterCalls).toHaveLength(1);
    expect(minterCalls[0]?.metadata).toEqual({ level: "A2", scenario: "cafe", hints: true });
  });

  it("B20-AC-2: a request without hints mints metadata with no hints key", async () => {
    const res = await post({ level: "A2" });
    expect(res.statusCode).toBe(200);
    expect(minterCalls).toHaveLength(1);
    const metadata = minterCalls[0]?.metadata as Record<string, unknown>;
    expect("hints" in metadata).toBe(false);
    expect(metadata).toEqual({ level: "A2" });
  });

  it("B20-AC-2: hints \"yes\" is a 400 and mints nothing", async () => {
    const res = await post({ level: "A1", hints: "yes" });
    expect(res.statusCode).toBe(400);
    expect(minterCalls).toHaveLength(0);
  });

  it("B20-AC-2: hints 1 is a 400 and mints nothing", async () => {
    const res = await post({ level: "A1", hints: 1 });
    expect(res.statusCode).toBe(400);
    expect(minterCalls).toHaveLength(0);
  });

  it("B20-AC-3: the session row has the same fields as today", async () => {
    const res = await post({ level: "A1", hints: true });
    expect(res.statusCode).toBe(200);
    const rows = await dbHandle.db.select().from(tutorSessions);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ["durationSec", "endedAt", "id", "level", "roomName", "startedAt", "userId"].sort(),
    );
    expect(rows[0]?.level).toBe("A1");
  });

  it("B20-AC-3: a request without auth is still a 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/tutor/session",
      payload: { level: "A1", hints: true },
    });
    expect(res.statusCode).toBe(401);
    expect(minterCalls).toHaveLength(0);
  });
});

describe("B20-AC-3: real LiveKit minter", () => {
  const secret = "s".repeat(40);
  beforeEach(() => {
    lk.createRoom.mockReset();
    lk.updateRoomMetadata.mockReset();
    lk.createRoom.mockResolvedValue(undefined);
    lk.updateRoomMetadata.mockResolvedValue(undefined);
  });

  it("B20-AC-3: writes the room metadata when hints is the only field (false)", async () => {
    const minter = createLiveKitMinter("api-key", secret, "wss://x.livekit.test");
    await minter.mint("user-1", "room-h", { hints: false });
    expect(lk.createRoom).toHaveBeenCalledWith({
      name: "room-h",
      metadata: JSON.stringify({ hints: false }),
    });
  });

  it("B20-AC-3: writes the room metadata when hints is the only field (true)", async () => {
    const minter = createLiveKitMinter("api-key", secret, "wss://x.livekit.test");
    await minter.mint("user-1", "room-t", { hints: true });
    expect(lk.createRoom).toHaveBeenCalledWith({
      name: "room-t",
      metadata: JSON.stringify({ hints: true }),
    });
  });
});
