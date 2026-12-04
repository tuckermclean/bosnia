import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { courses, exercises, lessons, skills, units, userSkillProgress } from "../src/db/schema.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";
import { sql } from "drizzle-orm";
import { seedCourse, type RawCourse } from "../scripts/seed-course.js";

describe("B26 pins", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    dbHandle = await createTestDb();
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
    await app.ready();

    const { db } = dbHandle;
    await db.insert(courses).values({ id: "b26-course", language: "bs", title: "B26 course" });
    await db
      .insert(units)
      .values({ id: "b26-unit", courseId: "b26-course", level: "A1", orderIndex: 0, title: "U", titleEn: "U" });
    await db.insert(skills).values({ id: "b26-skill", unitId: "b26-unit", orderIndex: 0, title: "S", titleEn: "S" });
    await db.insert(lessons).values({ id: "b26-lesson", skillId: "b26-skill", orderIndex: 0, title: "L" });
    for (let i = 0; i < 3; i++) {
      await db.insert(exercises).values({
        id: `b26-lesson-ex-${i}`,
        lessonId: "b26-lesson",
        orderIndex: i,
        type: "multiple_choice",
        payload: { prompt: `prompt ${i}`, answer: "a", choices: ["a", "b"] },
      });
    }
  });

  afterEach(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function registerUser() {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "b26@example.com", password: "password1" },
    });
    return res.json() as { accessToken: string };
  }

  it("pin B03-AC-3: initSchema() is safe to run on a database that already has the tables", async () => {
    await expect(dbHandle.initSchema()).resolves.toBeUndefined();
    await expect(dbHandle.initSchema()).resolves.toBeUndefined();
    const rows = await dbHandle.db.select().from(lessons).where(eq(lessons.id, "b26-lesson"));
    expect(rows).toHaveLength(1);
  });

  it("pin B07-AC-13: an unknown lesson id is answered 404 by GET /api/lessons/:id and by lesson-complete", async () => {
    const { accessToken } = await registerUser();
    const headers = { authorization: `Bearer ${accessToken}` };

    const get = await app.inject({ method: "GET", url: "/api/lessons/b26-no-such-lesson", headers });
    expect(get.statusCode).toBe(404);

    const complete = await app.inject({
      method: "POST",
      url: "/api/progress/lesson-complete",
      headers,
      payload: { lessonId: "b26-no-such-lesson", correctCount: 3, total: 3 },
    });
    expect(complete.statusCode).toBe(404);
  });

  it("pin B07-AC-14: a skill's crown level never exceeds 5", async () => {
    const { accessToken } = await registerUser();
    const headers = { authorization: `Bearer ${accessToken}` };
    for (let i = 0; i < 7; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/progress/lesson-complete",
        headers,
        payload: { lessonId: "b26-lesson", correctCount: 3, total: 3 },
      });
      expect(res.statusCode).toBe(200);
    }
    const rows = await dbHandle.db
      .select()
      .from(userSkillProgress)
      .where(eq(userSkillProgress.skillId, "b26-skill"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.crownLevel).toBe(5);
  });
});

// ── B26: item ids, the answer route, refusals, no side effects ─────────
type B26Ex = Record<string, unknown> & { id: string; type: string; prompt: string };

const B26_S1_VOCAB = [
  { bs: "dobar dan", en: "good day" },
  { bs: "hvala", en: "thank you" },
  { bs: "kako si", en: "how are you" },
  { bs: "mačka", en: "cat" },
  { bs: "pas", en: "dog" },
];
const B26_S2_VOCAB = [
  { bs: "knjiga", en: "book" },
  { bs: "hvala", en: "thank you" },
];
const id1 = (n: number) => `b26-s1-vocab-${n}`;

const B26_EXERCISES: { ex: B26Ex; ids: string[] }[] = [
  {
    ex: { id: "b26-e-enbs", type: "multiple_choice", prompt: "cat", translationDirection: "en->bs", answer: "Mačka", choices: ["Mačka", "x"] },
    ids: [id1(4)],
  },
  {
    ex: { id: "b26-e-bsen", type: "multiple_choice", prompt: "hvala", translationDirection: "bs->en", answer: "Thank you", choices: ["Thank you", "x"] },
    ids: [id1(2)],
  },
  {
    ex: { id: "b26-e-nodir", type: "multiple_choice", prompt: "dog", answer: "pas", choices: ["pas", "x"] },
    ids: [id1(5)],
  },
  {
    ex: { id: "b26-e-qmark", type: "multiple_choice", prompt: "q", translationDirection: "bs->en", answer: "HOW ARE YOU?", choices: ["HOW ARE YOU?", "x"] },
    ids: [id1(3)],
  },
  {
    ex: { id: "b26-e-bsen-bsanswer", type: "multiple_choice", prompt: "q", translationDirection: "bs->en", answer: "pas", choices: ["pas", "x"] },
    ids: [],
  },
  {
    ex: {
      id: "b26-e-match",
      type: "match_pairs",
      prompt: "match",
      pairs: [
        { bs: "pas", en: "dog" },
        { bs: "Hvala.", en: "thank you" },
        { bs: "pas", en: "dog again" },
        { bs: "zzz", en: "nothing" },
      ],
    },
    ids: [id1(2), id1(5)],
  },
  {
    ex: { id: "b26-e-bank", type: "word_bank", prompt: "b", answer: "Dobar  dan!", choices: ["dobar", "dan"] },
    ids: [id1(1)],
  },
  { ex: { id: "b26-e-listen", type: "listen_choose", prompt: "l", targetPhrase: "Kako si?", choices: ["a", "b"] }, ids: [id1(3)] },
  { ex: { id: "b26-e-speak", type: "speak", prompt: "s", targetPhrase: "hvala" }, ids: [id1(2)] },
  {
    ex: { id: "b26-e-nomatch", type: "multiple_choice", prompt: "n", translationDirection: "en->bs", answer: "nešto drugo", choices: ["nešto drugo", "x"] },
    ids: [],
  },
  {
    ex: { id: "b26-e-otherskill", type: "multiple_choice", prompt: "book", answer: "knjiga", choices: ["knjiga", "x"] },
    ids: [],
  },
];

function b26Course(): RawCourse {
  const lesson = (id: string, exs: B26Ex[]) => ({ id, order: 1, title: "L", exercises: exs });
  return {
    language: "bs",
    units: [
      {
        id: "b26-u1",
        level: "A1",
        order: 1,
        title: "U",
        titleEn: "U",
        theme: "t",
        skills: [
          {
            id: "b26-s1",
            order: 1,
            title: "S1",
            titleEn: "S1",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            vocab: B26_S1_VOCAB,
            lessons: [lesson("b26-s1-l1", B26_EXERCISES.map((e) => e.ex))],
          },
          {
            id: "b26-s2",
            order: 2,
            title: "S2",
            titleEn: "S2",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            vocab: B26_S2_VOCAB,
            lessons: [
              lesson("b26-s2-l1", [
                { id: "b26-s2-e1", type: "multiple_choice", prompt: "book", answer: "knjiga", choices: ["knjiga", "x"] },
              ]),
            ],
          },
        ],
      },
    ],
  } as unknown as RawCourse;
}

describe("B26 answer results", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    dbHandle = await createTestDb();
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
    await app.ready();
    await seedCourse(dbHandle.db, b26Course());
  });

  afterEach(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function token(email = "b26@example.com") {
    const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: "password1" } });
    return (res.json() as { accessToken: string }).accessToken;
  }
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const post = (payload: unknown, t?: string) =>
    app.inject({ method: "POST", url: "/api/progress/answer", headers: t ? auth(t) : {}, payload: payload as object });

  // Throws (a normal test failure) when the table does not exist.
  async function answerRows(): Promise<Record<string, unknown>[]> {
    const res = await dbHandle.db.execute(
      sql`select user_id, exercise_id, session_id, item_ids, item_correct, correct, answer, answered_at from answer_results order by id`,
    );
    return (res as unknown as { rows: Record<string, unknown>[] }).rows;
  }

  async function userIdOfToken(t: string) {
    const res = await app.inject({ method: "GET", url: "/api/progress", headers: auth(t) });
    return (res.json() as { stats: { userId: string } }).stats.userId;
  }

  describe("item ids", () => {
    for (const { ex, ids } of B26_EXERCISES) {
      it(`B26-AC-1: ${ex.id} (${ex.type}) gets itemIds ${JSON.stringify(ids)}`, async () => {
        const rows = await dbHandle.db.select().from(exercises).where(eq(exercises.id, ex.id));
        const payload = rows[0]!.payload as unknown as { itemIds?: string[] };
        expect(payload.itemIds).toEqual(ids);
      });
    }

    it("B26-AC-1: every exercise of every skill has an itemIds list, ids are <skillId>-vocab-<n>", async () => {
      const rows = await dbHandle.db.select().from(exercises);
      expect(rows.length).toBe(B26_EXERCISES.length + 1);
      for (const r of rows) {
        const ids = (r.payload as unknown as { itemIds?: string[] }).itemIds;
        expect(Array.isArray(ids)).toBe(true);
      }
      const s2 = rows.find((r) => r.id === "b26-s2-e1")!;
      expect((s2.payload as unknown as { itemIds?: string[] }).itemIds).toEqual(["b26-s2-vocab-1"]);
    });
  });

  describe("recorded", () => {
    it("B26-AC-2: a post answers 200 {recorded: true} and stores one row with the user, exercise, item ids, correct, null item_correct, null session and a time", async () => {
      const t = await token();
      const uid = await userIdOfToken(t);
      const res = await post({ exerciseId: "b26-e-match", correct: true }, t);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ recorded: true });
      const rows = await answerRows();
      expect(rows).toHaveLength(1);
      const r = rows[0]!;
      expect(r.user_id).toBe(uid);
      expect(r.exercise_id).toBe("b26-e-match");
      expect(r.item_ids).toEqual([id1(2), id1(5)]);
      expect(r.correct).toBe(true);
      expect(r.item_correct).toBeNull();
      expect(r.session_id).toBeNull();
      expect(r.answered_at).toBeTruthy();
    });

    it("B26-AC-2: a wrong answer stores correct false", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-e-speak", correct: false }, t);
      expect(res.statusCode).toBe(200);
      const rows = await answerRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.correct).toBe(false);
      expect(rows[0]!.item_ids).toEqual([id1(2)]);
    });

    it("B26-AC-2: two posts store two rows", async () => {
      const t = await token();
      expect((await post({ exerciseId: "b26-e-speak", correct: true }, t)).statusCode).toBe(200);
      expect((await post({ exerciseId: "b26-e-speak", correct: true }, t)).statusCode).toBe(200);
      expect(await answerRows()).toHaveLength(2);
    });

    it("B26-AC-2: an exercise inserted without itemIds stores []", async () => {
      await dbHandle.db.insert(exercises).values({
        id: "b26-direct",
        lessonId: "b26-s1-l1",
        orderIndex: 99,
        type: "multiple_choice",
        payload: { prompt: "p", answer: "a", choices: ["a", "b"] },
      });
      const t = await token();
      const res = await post({ exerciseId: "b26-direct", correct: true }, t);
      expect(res.statusCode).toBe(200);
      const rows = await answerRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.item_ids).toEqual([]);
    });
  });

  describe("refused", () => {
    it("B26-AC-3: an unknown exercise is 404 and stores no row", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-nope", correct: true }, t);
      expect(res.statusCode).toBe(404);
      expect(res.json()).not.toMatchObject({ message: expect.stringContaining("Route POST") });
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: an exercise of a locked skill is 403 and stores no row", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-s2-e1", correct: true }, t);
      expect(res.statusCode).toBe(403);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: a body without correct is 400 and stores no row", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-e-speak" }, t);
      expect(res.statusCode).toBe(400);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: an empty exerciseId is 400 and stores no row", async () => {
      const t = await token();
      const res = await post({ exerciseId: "", correct: true }, t);
      expect(res.statusCode).toBe(400);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: no token is 401 and stores no row", async () => {
      const res = await post({ exerciseId: "b26-e-speak", correct: true });
      expect(res.statusCode).toBe(401);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: order: no token with a bad body is 401", async () => {
      const res = await post({ exerciseId: "" });
      expect(res.statusCode).toBe(401);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: order: a bad body for an unknown exercise is 400", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-nope" }, t);
      expect(res.statusCode).toBe(400);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: order: an unknown exercise is 404 before any lock check", async () => {
      const t = await token();
      const res = await post({ exerciseId: "b26-s2-nope", correct: false }, t);
      expect(res.statusCode).toBe(404);
      expect(await answerRows()).toHaveLength(0);
    });

    it("B26-AC-3: a locked skill that has progress unlocked is accepted (403 is the lock, not the skill)", async () => {
      const t = await token();
      const uid = await userIdOfToken(t);
      await dbHandle.db.insert(userSkillProgress).values({ userId: uid, skillId: "b26-s2", crownLevel: 0, unlocked: true });
      const res = await post({ exerciseId: "b26-s2-e1", correct: true }, t);
      expect(res.statusCode).toBe(200);
      expect(await answerRows()).toHaveLength(1);
    });
  });

  describe("no side effects", () => {
    it("B26-AC-3: posts leave xp, hearts, streak and skill progress unchanged", async () => {
      const t = await token();
      const before = (await app.inject({ method: "GET", url: "/api/progress", headers: auth(t) })).json();
      const ok1 = await post({ exerciseId: "b26-e-match", correct: true }, t);
      const ok2 = await post({ exerciseId: "b26-e-speak", correct: false }, t);
      expect(ok1.statusCode).toBe(200);
      expect(ok2.statusCode).toBe(200);
      await post({ exerciseId: "b26-s2-e1", correct: true }, t);
      const after = (await app.inject({ method: "GET", url: "/api/progress", headers: auth(t) })).json();
      expect(after).toEqual(before);
      expect(await answerRows()).toHaveLength(2);
    });
  });
});
