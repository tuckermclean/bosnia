import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { answerResults, exercises } from "../src/db/schema.js";
import { loadLearningSettings } from "../src/learning-settings.js";
import type { ItemState } from "../src/services/memory.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";
import jwt from "jsonwebtoken";
import { signAccessToken } from "../src/services/auth.js";
import { seedCourse, type RawCourse } from "../scripts/seed-course.js";

const DAY = 86_400_000;
const settings = loadLearningSettings({});
const MEMORY_MODULE = "../src/services/memory.js";
type MemoryModule = typeof import("../src/services/memory.js");
let getMemoryScheme: MemoryModule["getMemoryScheme"];
let recordMemory: MemoryModule["recordMemory"];
let backfillMemory: MemoryModule["backfillMemory"];
let loadMemory: MemoryModule["loadMemory"];
let scheme: ReturnType<MemoryModule["getMemoryScheme"]>;
// Loaded per test, so a missing module fails each case on its own line.
beforeEach(async () => {
  const mod = (await import(/* @vite-ignore */ MEMORY_MODULE)) as MemoryModule;
  ({ getMemoryScheme, recordMemory, backfillMemory, loadMemory } = mod);
  scheme = getMemoryScheme(settings);
});

// ── The scheme, with fixed times ───────────────────────────────────────
describe("B29 Leitner scheme", () => {
  it("B29-AC-1: a first correct answer gives strength 2, last_promoted its UTC date and next_due exactly one day after last_seen", () => {
    const at = new Date("2026-03-10T10:17:00.123Z");
    const s = scheme.update(scheme.initial(), true, at);
    expect(s.strength).toBe(2);
    expect(s.lastPromoted).toBe("2026-03-10");
    expect(s.lastSeen.getTime()).toBe(at.getTime());
    expect(s.nextDue.getTime()).toBe(at.getTime() + DAY);
    expect(s.recent).toBe("1");
  });

  it("B29-AC-1: initial() starts at strength 1 with no promotion", () => {
    const s = scheme.initial();
    expect(s.strength).toBe(1);
    expect(s.lastPromoted).toBeNull();
  });

  it("B29-AC-1: a second correct answer the same UTC day keeps strength 2 and last_promoted, next_due from the new last_seen", () => {
    const s1 = scheme.update(scheme.initial(), true, new Date("2026-03-10T10:00:00Z"));
    const at = new Date("2026-03-10T15:30:00Z");
    const s2 = scheme.update(s1, true, at);
    expect(s2.strength).toBe(2);
    expect(s2.lastPromoted).toBe("2026-03-10");
    expect(s2.lastSeen.getTime()).toBe(at.getTime());
    expect(s2.nextDue.getTime()).toBe(at.getTime() + DAY);
    expect(s2.recent).toBe("11");
  });

  it("B29-AC-1: a correct answer the next UTC day, even an hour later across midnight, gives strength 3 and next_due three days on", () => {
    const s1 = scheme.update(scheme.initial(), true, new Date("2026-03-10T23:30:00Z"));
    const at = new Date("2026-03-11T00:30:00Z");
    const s2 = scheme.update(s1, true, at);
    expect(s2.strength).toBe(3);
    expect(s2.lastPromoted).toBe("2026-03-11");
    expect(s2.nextDue.getTime()).toBe(at.getTime() + 3 * DAY);
  });

  it("B29-AC-1: a wrong answer gives strength 1, keeps last_promoted and sets next_due equal to last_seen", () => {
    const s1 = scheme.update(scheme.initial(), true, new Date("2026-03-10T10:00:00Z"));
    const at = new Date("2026-03-12T08:00:00Z");
    const s2 = scheme.update(s1, false, at);
    expect(s2.strength).toBe(1);
    expect(s2.lastPromoted).toBe("2026-03-10");
    expect(s2.lastSeen.getTime()).toBe(at.getTime());
    expect(s2.nextDue.getTime()).toBe(s2.lastSeen.getTime());
    expect(s2.recent).toBe("10");
  });

  it("B29-AC-1: a wrong first answer gives strength 1 and no last_promoted", () => {
    const at = new Date("2026-03-10T10:00:00Z");
    const s = scheme.update(scheme.initial(), false, at);
    expect(s.strength).toBe(1);
    expect(s.lastPromoted).toBeNull();
    expect(s.nextDue.getTime()).toBe(at.getTime());
  });

  it("B29-AC-1: strength stops at 5 and next_due is then sixteen days on", () => {
    let s: ItemState = scheme.initial();
    const strengths: number[] = [];
    for (let d = 1; d <= 7; d++) {
      s = scheme.update(s, true, new Date(Date.UTC(2026, 2, d, 12)));
      strengths.push(s.strength);
    }
    expect(strengths).toEqual([2, 3, 4, 5, 5, 5, 5]);
    expect(s.nextDue.getTime()).toBe(s.lastSeen.getTime() + 16 * DAY);
  });

  it("B29-AC-1: recent keeps the last five results, oldest first", () => {
    let s: ItemState = scheme.initial();
    const results = [true, false, true, true, false, false, true];
    results.forEach((c, i) => {
      s = scheme.update(s, c, new Date(Date.UTC(2026, 2, 1 + i, 12)));
    });
    expect(s.recent).toBe("11001");
  });

  it("B29-AC-1: under a zone far from UTC, promotion is once per UTC day, not per local day", () => {
    const hadTZ = Object.prototype.hasOwnProperty.call(process.env, "TZ");
    const oldTZ = process.env.TZ;
    try {
      for (const [zone, localDay] of [
        ["America/Los_Angeles", 9],
        ["Pacific/Kiritimati", 10],
      ] as const) {
        process.env.TZ = zone;
        const day = new Date("2026-03-10T02:00:00Z").getDate();
        if (day !== localDay) throw new Error(`the ${zone} time zone did not take effect (local day is ${day})`);
        const s1 = scheme.update(scheme.initial(), true, new Date("2026-03-10T23:30:00Z"));
        const s2 = scheme.update(s1, true, new Date("2026-03-11T00:30:00Z"));
        expect(s2.strength).toBe(3);
        expect(s2.lastPromoted).toBe("2026-03-11");
      }
      process.env.TZ = "America/Los_Angeles";
      const t1 = scheme.update(scheme.initial(), true, new Date("2026-03-10T01:00:00Z"));
      const t2 = scheme.update(t1, true, new Date("2026-03-10T07:30:00Z"));
      expect(t2.strength).toBe(2);
      expect(t2.lastPromoted).toBe("2026-03-10");
    } finally {
      if (hadTZ) process.env.TZ = oldTZ;
      else delete process.env.TZ;
    }
  });
});

describe("B29 due and weak", () => {
  const base = (over: Partial<ItemState>): ItemState => ({
    strength: 3,
    lastSeen: new Date("2026-03-10T00:00:00Z"),
    nextDue: new Date("2026-03-13T00:00:00Z"),
    lastPromoted: "2026-03-10",
    recent: "11111",
    ...over,
  });

  it("B29-AC-2: isDue is true at next_due and after, false a millisecond before", () => {
    const s = base({});
    const due = s.nextDue.getTime();
    expect(scheme.isDue(s, new Date(due))).toBe(true);
    expect(scheme.isDue(s, new Date(due + 1))).toBe(true);
    expect(scheme.isDue(s, new Date(due + 10 * DAY))).toBe(true);
    expect(scheme.isDue(s, new Date(due - 1))).toBe(false);
  });

  it("B29-AC-2: isWeak is true at strength 1 and at strength 2", () => {
    expect(scheme.isWeak(base({ strength: 2 }))).toBe(true);
    expect(scheme.isWeak(base({ strength: 1 }))).toBe(true);
  });

  it("B29-AC-2: isWeak is false at strength 3 with recent 11011", () => {
    expect(scheme.isWeak(base({ strength: 3, recent: "11011" }))).toBe(false);
  });

  it("B29-AC-2: isWeak is true at strength 3 with recent 11001 and with 00011", () => {
    expect(scheme.isWeak(base({ strength: 3, recent: "11001" }))).toBe(true);
    expect(scheme.isWeak(base({ strength: 3, recent: "00011" }))).toBe(true);
  });
});

describe("B29 scheme from settings", () => {
  it("B29-AC-3: getMemoryScheme with intervals [0, 2, 4, 8, 16] gives next_due two days on after a first correct answer", () => {
    const custom = getMemoryScheme({ ...settings, leitnerIntervalsDays: [0, 2, 4, 8, 16] });
    const at = new Date("2026-03-10T10:00:00Z");
    const s = custom.update(custom.initial(), true, at);
    expect(s.strength).toBe(2);
    expect(s.nextDue.getTime()).toBe(at.getTime() + 2 * DAY);
  });
});

// ── With a database ────────────────────────────────────────────────────
function course(): RawCourse {
  const lesson = (id: string, exs: Record<string, unknown>[]) => ({ id, order: 1, title: "L", exercises: exs });
  return {
    language: "bs",
    units: [
      {
        id: "m29-u1",
        level: "A1",
        order: 1,
        title: "U",
        titleEn: "U",
        theme: "t",
        skills: [
          {
            id: "m29-s1",
            order: 1,
            title: "S1",
            titleEn: "S1",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            vocab: [
              { bs: "dobar dan", en: "good day" },
              { bs: "hvala", en: "thank you" },
              { bs: "pas", en: "dog" },
            ],
            lessons: [
              lesson("m29-s1-l1", [
                {
                  id: "m29-e-match",
                  type: "match_pairs",
                  prompt: "match",
                  pairs: [
                    { bs: "pas", en: "dog" },
                    { bs: "hvala", en: "thank you" },
                  ],
                },
              ]),
            ],
          },
        ],
      },
    ],
  } as unknown as RawCourse;
}

const rowsOf = (res: unknown) => (res as { rows: Record<string, unknown>[] }).rows;

describe("B29 learner memory with a database", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;
  let matchIds: string[];

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T09:00:00Z"));
    dbHandle = await createTestDb();
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
    // A learner's client refreshes its access token; the fake clock jumps past the 15-minute TTL.
    app.addHook("onRequest", async (request) => {
      const m = /^Bearer (.+)$/.exec(request.headers.authorization ?? "");
      const sub = m ? (jwt.decode(m[1]!) as { sub?: unknown } | null)?.sub : undefined;
      if (typeof sub === "string") request.headers.authorization = `Bearer ${signAccessToken(sub)}`;
    });
    await app.ready();
    await seedCourse(dbHandle.db, course());
    const res = await dbHandle.db.execute(sql`select payload from exercises where id = 'm29-e-match'`);
    matchIds = (rowsOf(res)[0]!.payload as { itemIds: string[] }).itemIds;
    // A second exercise whose item list names one item without a pool row.
    await dbHandle.db.insert(exercises).values({
      id: "m29-e-ghost",
      lessonId: "m29-s1-l1",
      orderIndex: 50,
      type: "multiple_choice",
      payload: { prompt: "p", answer: "a", choices: ["a", "b"], itemIds: [matchIds[0]!, "m29-ghost"] },
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
    await dbHandle.close();
  });

  async function register(email: string) {
    const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: "password1" } });
    const token = (res.json() as { accessToken: string }).accessToken;
    const prog = await app.inject({ method: "GET", url: "/api/progress", headers: { authorization: `Bearer ${token}` } });
    return { token, userId: (prog.json() as { stats: { userId: string } }).stats.userId };
  }
  const answer = (token: string, exerciseId: string, correct: boolean) =>
    app.inject({
      method: "POST",
      url: "/api/progress/answer",
      headers: { authorization: `Bearer ${token}` },
      payload: { exerciseId, correct },
    });
  async function memoryRows() {
    const res = await dbHandle.db.execute(
      sql`select user_id, item_id, strength, last_seen, next_due, last_promoted, recent from learner_items order by user_id, item_id`,
    );
    return rowsOf(res);
  }
  const ms = (v: unknown) => new Date(v as string | Date).getTime();

  describe("from the route", () => {
    it("B29-AC-4: an answer creates a row per item with last_seen equal to the answer's answered_at", async () => {
      const { token, userId } = await register("m29a@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00.456Z"));
      expect((await answer(token, "m29-e-match", true)).statusCode).toBe(200);
      const ar = rowsOf(await dbHandle.db.execute(sql`select answered_at from answer_results`));
      expect(ar).toHaveLength(1);
      const answeredAt = ms(ar[0]!.answered_at);
      const rows = await memoryRows();
      expect(rows.map((r) => r.item_id).sort()).toEqual([...matchIds].sort());
      for (const r of rows) {
        expect(r.user_id).toBe(userId);
        expect(r.strength).toBe(2);
        expect(ms(r.last_seen)).toBe(answeredAt);
        expect(ms(r.next_due)).toBe(answeredAt + DAY);
        expect(r.recent).toBe("1");
      }
    });

    it("B29-AC-4: a wrong answer after sets both rows to strength 1", async () => {
      const { token } = await register("m29b@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(token, "m29-e-match", true);
      vi.setSystemTime(new Date("2026-03-10T11:00:00Z"));
      await answer(token, "m29-e-match", false);
      const rows = await memoryRows();
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.strength).toBe(1);
        expect(r.recent).toBe("10");
        expect(ms(r.last_seen)).toBe(new Date("2026-03-10T11:00:00Z").getTime());
      }
    });

    it("B29-AC-4: an item id without a pool row gets no row", async () => {
      const { token } = await register("m29c@example.com");
      expect((await answer(token, "m29-e-ghost", true)).statusCode).toBe(200);
      const rows = await memoryRows();
      expect(rows.map((r) => r.item_id)).toEqual([matchIds[0]]);
      const ghost = rowsOf(await dbHandle.db.execute(sql`select 1 from learner_items where item_id = 'm29-ghost'`));
      expect(ghost).toHaveLength(0);
    });

    it("B29-AC-4: when the memory update fails the answer is not recorded (one transaction)", async () => {
      const { token, userId } = await register("m29j@example.com");
      await dbHandle.db.execute(sql`drop table learner_items`);
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      const res = await answer(token, "m29-e-match", true);
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      const ar = rowsOf(await dbHandle.db.execute(sql`select 1 from answer_results where user_id = ${userId}`));
      expect(ar).toHaveLength(0);
    });

    it("B29-AC-4: the route writes its own now as answered_at, not the column default", async () => {
      const { token } = await register("m29k@example.com");
      await dbHandle.db.execute(sql`alter table answer_results alter column answered_at set default '2000-01-01T00:00:00Z'`);
      const at = new Date("2026-03-10T10:00:00.789Z");
      vi.setSystemTime(at);
      expect((await answer(token, "m29-e-match", true)).statusCode).toBe(200);
      const ar = rowsOf(await dbHandle.db.execute(sql`select answered_at from answer_results`));
      expect(ar).toHaveLength(1);
      expect(ms(ar[0]!.answered_at)).toBe(at.getTime());
      const rows = await memoryRows();
      expect(rows).toHaveLength(2);
      for (const r of rows) expect(ms(r.last_seen)).toBe(ms(ar[0]!.answered_at));
    });
  });

  describe("per item", () => {
    it("B29-AC-4: recordMemory with itemCorrect [true, false] and correct false raises the first item and sets the second to 1", async () => {
      const { userId } = await register("m29d@example.com");
      const at = new Date("2026-03-10T10:00:00Z");
      await dbHandle.db.transaction(async (tx) => {
        await recordMemory(tx, userId, matchIds, [true, false], false, at);
      });
      const m = await loadMemory(dbHandle.db, userId, matchIds);
      expect(m.get(matchIds[0]!)!.strength).toBe(2);
      expect(m.get(matchIds[0]!)!.recent).toBe("1");
      expect(m.get(matchIds[1]!)!.strength).toBe(1);
      expect(m.get(matchIds[1]!)!.recent).toBe("0");
      expect(m.get(matchIds[1]!)!.lastSeen.getTime()).toBe(at.getTime());
    });

    it("B29-AC-4: recordMemory with itemCorrect null gives both items the answer's correct", async () => {
      const { userId } = await register("m29e@example.com");
      const at = new Date("2026-03-10T10:00:00Z");
      await dbHandle.db.transaction(async (tx) => {
        await recordMemory(tx, userId, matchIds, null, true, at);
      });
      const m = await loadMemory(dbHandle.db, userId, matchIds);
      expect(m.get(matchIds[0]!)!.strength).toBe(2);
      expect(m.get(matchIds[1]!)!.strength).toBe(2);
    });

    it("B29-AC-4: recordMemory with itemCorrect [false, true] and correct true gives item 0 strength 1 and item 1 strength 2", async () => {
      const { userId } = await register("m29k@example.com");
      const at = new Date("2026-03-10T10:00:00Z");
      await dbHandle.db.transaction(async (tx) => {
        await recordMemory(tx, userId, matchIds, [false, true], true, at);
      });
      const m = await loadMemory(dbHandle.db, userId, matchIds);
      expect(m.get(matchIds[0]!)!.strength).toBe(1);
      expect(m.get(matchIds[0]!)!.recent).toBe("0");
      expect(m.get(matchIds[1]!)!.strength).toBe(2);
      expect(m.get(matchIds[1]!)!.recent).toBe("1");
    });
  });

  describe("backfill", () => {
    async function liveHistory() {
      const a = await register("m29f@example.com");
      const b = await register("m29g@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(a.token, "m29-e-match", true);
      await answer(b.token, "m29-e-ghost", false);
      vi.setSystemTime(new Date("2026-03-11T10:00:00Z"));
      await answer(a.token, "m29-e-match", true);
      // An answer with item_correct, which the route does not take: written as the route would.
      const at = new Date("2026-03-12T10:00:00Z");
      await dbHandle.db.transaction(async (tx) => {
        await tx.insert(answerResults).values({
          id: "m29-r-itemcorrect",
          userId: a.userId,
          exerciseId: "m29-e-match",
          sessionId: null,
          itemIds: matchIds,
          itemCorrect: [true, false],
          correct: false,
          answer: null,
          answeredAt: at,
        });
        await recordMemory(tx, a.userId, matchIds, [true, false], false, at);
      });
      return { a, b };
    }

    it("B29-AC-5: backfillMemory rebuilds the rows the answers gave live and returns the users and rows", async () => {
      await liveHistory();
      const live = await memoryRows();
      expect(live).toHaveLength(3);
      await dbHandle.db.execute(sql`delete from learner_items`);
      const result = await backfillMemory(dbHandle.db);
      expect(result).toEqual({ users: 2, rows: 3 });
      expect(JSON.stringify(await memoryRows())).toBe(JSON.stringify(live));
    });

    it("B29-AC-5: backfillMemory replaces a user's existing rows, corrupt ones and leftovers alike", async () => {
      const { a } = await liveHistory();
      const live = await memoryRows();
      const own = (await dbHandle.db.execute(sql`select item_id from learner_items where user_id = ${a.userId}`)) as unknown;
      const answered = rowsOf(own).map((r) => r.item_id as string);
      const spare = rowsOf(await dbHandle.db.execute(sql`select id from pool_items order by id`))
        .map((r) => r.id as string)
        .filter((id) => !answered.includes(id));
      expect(spare).toHaveLength(1);
      await dbHandle.db.execute(
        sql`update learner_items set strength = 5, recent = '11111', next_due = '2030-01-01T00:00:00Z', last_promoted = '2030-01-01'
            where user_id = ${a.userId} and item_id = ${answered[0]!}`,
      );
      await dbHandle.db.execute(
        sql`insert into learner_items (user_id, item_id, strength, last_seen, next_due, last_promoted, recent)
            values (${a.userId}, ${spare[0]!}, 4, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', '2026-01-01', '111')`,
      );
      expect(JSON.stringify(await memoryRows())).not.toBe(JSON.stringify(live));
      await backfillMemory(dbHandle.db);
      expect(JSON.stringify(await memoryRows())).toBe(JSON.stringify(live));
    });

    it("B29-AC-5: a second run gives the same rows", async () => {
      await liveHistory();
      await dbHandle.db.execute(sql`delete from learner_items`);
      await backfillMemory(dbHandle.db);
      const first = JSON.stringify(await memoryRows());
      const again = await backfillMemory(dbHandle.db);
      expect(again).toEqual({ users: 2, rows: 3 });
      expect(JSON.stringify(await memoryRows())).toBe(first);
    });

    it("B29-AC-5: two results with one answered_at are applied in id order", async () => {
      const { userId } = await register("m29h@example.com");
      const at = new Date("2026-03-10T10:00:00Z");
      // Inserted in the opposite order of their ids: r-1 (wrong) must apply before r-2 (correct).
      for (const [id, correct] of [["m29-r-2", true], ["m29-r-1", false]] as const) {
        await dbHandle.db.insert(answerResults).values({
          id,
          userId,
          exerciseId: "m29-e-match",
          sessionId: null,
          itemIds: [matchIds[0]!],
          itemCorrect: null,
          correct,
          answer: null,
          answeredAt: at,
        });
      }
      await backfillMemory(dbHandle.db);
      const m = await loadMemory(dbHandle.db, userId, [matchIds[0]!]);
      const s = m.get(matchIds[0]!)!;
      expect(s.recent).toBe("01");
      expect(s.strength).toBe(2);
      expect(s.nextDue.getTime()).toBe(at.getTime() + DAY);
    });

    it("B29-AC-5: backfillMemory takes each item's own item_correct over the answer's correct", async () => {
      const { userId } = await register("m29l@example.com");
      await dbHandle.db.insert(answerResults).values({
        id: "m29-r-per-item",
        userId,
        exerciseId: "m29-e-match",
        sessionId: null,
        itemIds: matchIds,
        itemCorrect: [false, true],
        correct: true,
        answer: null,
        answeredAt: new Date("2026-03-10T10:00:00Z"),
      });
      await backfillMemory(dbHandle.db);
      const m = await loadMemory(dbHandle.db, userId, matchIds);
      expect(m.get(matchIds[0]!)!.strength).toBe(1);
      expect(m.get(matchIds[0]!)!.recent).toBe("0");
      expect(m.get(matchIds[1]!)!.strength).toBe(2);
      expect(m.get(matchIds[1]!)!.recent).toBe("1");
    });

    it("B29-AC-5: results are applied in answered_at order, before id order", async () => {
      const { userId } = await register("m29m@example.com");
      for (const [id, correct, when] of [
        ["m29-r-a", false, "2026-03-11T10:00:00Z"],
        ["m29-r-b", true, "2026-03-10T10:00:00Z"],
      ] as const) {
        await dbHandle.db.insert(answerResults).values({
          id,
          userId,
          exerciseId: "m29-e-match",
          sessionId: null,
          itemIds: [matchIds[0]!],
          itemCorrect: null,
          correct,
          answer: null,
          answeredAt: new Date(when),
        });
      }
      await backfillMemory(dbHandle.db);
      const s = (await loadMemory(dbHandle.db, userId, [matchIds[0]!])).get(matchIds[0]!)!;
      expect(s.recent).toBe("10");
      expect(s.strength).toBe(1);
    });

    it("B29-AC-5: backend/package.json has a backfill-memory script", () => {
      const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
        scripts: Record<string, string>;
      };
      expect(typeof pkg.scripts["backfill-memory"]).toBe("string");
    });
  });

  describe("loadMemory", () => {
    it("B29-AC-6: loadMemory returns the seen items' states and no entry for an unseen one", async () => {
      const { token, userId } = await register("m29i@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(token, "m29-e-ghost", true); // sees matchIds[0] only
      const m = await loadMemory(dbHandle.db, userId, [matchIds[0]!, matchIds[1]!]);
      expect(m.size).toBe(1);
      expect(m.has(matchIds[1]!)).toBe(false);
      const s = m.get(matchIds[0]!)!;
      expect(s.strength).toBe(2);
      expect(s.lastSeen.getTime()).toBe(new Date("2026-03-10T10:00:00Z").getTime());
      expect(s.nextDue.getTime()).toBe(new Date("2026-03-11T10:00:00Z").getTime());
      expect(s.lastPromoted).toBe("2026-03-10");
      expect(s.recent).toBe("1");
    });

    it("B29-AC-6: loadMemory returns only the given learner's rows, not another learner's", async () => {
      const a = await register("m29j-a@example.com");
      const b = await register("m29j-b@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(a.token, "m29-e-ghost", true); // A sees matchIds[0] only
      vi.setSystemTime(new Date("2026-03-10T11:30:00Z"));
      await answer(b.token, "m29-e-match", false); // B sees both items
      const m = await loadMemory(dbHandle.db, a.userId, [matchIds[0]!, matchIds[1]!]);
      expect(m.size).toBe(1);
      expect(m.has(matchIds[1]!)).toBe(false);
      const s = m.get(matchIds[0]!)!;
      expect(s.strength).toBe(2);
      expect(s.lastSeen.getTime()).toBe(new Date("2026-03-10T10:00:00Z").getTime());
    });

    it("B29-AC-6: loadMemory returns only the items asked for", async () => {
      const { token, userId } = await register("m29k@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(token, "m29-e-match", true); // sees both items
      const m = await loadMemory(dbHandle.db, userId, [matchIds[0]!]);
      expect(m.size).toBe(1);
      expect(m.has(matchIds[0]!)).toBe(true);
      expect(m.has(matchIds[1]!)).toBe(false);
    });

    it("B29-AC-6: loadMemory ignores a row whose pool item is gone", async () => {
      const { token, userId } = await register("m29l@example.com");
      vi.setSystemTime(new Date("2026-03-10T10:00:00Z"));
      await answer(token, "m29-e-match", true); // sees both items
      // A reseed that removed the item deletes its pool row; learner_items has no foreign key.
      await dbHandle.db.execute(sql`delete from pool_items where id = ${matchIds[1]!}`);
      const kept = await dbHandle.db.execute(sql`select item_id from learner_items where item_id = ${matchIds[1]!}`);
      expect(rowsOf(kept).length).toBe(1);
      const m = await loadMemory(dbHandle.db, userId, [matchIds[0]!, matchIds[1]!]);
      expect(m.size).toBe(1);
      expect(m.has(matchIds[0]!)).toBe(true);
      expect(m.has(matchIds[1]!)).toBe(false);
    });
  });
});
