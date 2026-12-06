import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp, type BuildAppOptions } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { poolItems, userSkillProgress } from "../src/db/schema.js";
import { loadLearningSettings, type LearningSettings } from "../src/learning-settings.js";
import { assembleSession } from "../src/services/assembler.js";
import { KINDS, type PoolItem } from "../src/services/exercise-templates.js";
import { loadMemory } from "../src/services/memory.js";
import { seedCourse, type AudioManifest, type RawCourse } from "../scripts/seed-course.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

// B31: the session API. The fixtures below are shared by every case of this file: an in-test course seeded by B27's
// `seedCourse` (so its pools are real pool_items rows), a sign-up helper, a buildApp helper and raw-SQL readers for
// the learning_sessions table (no schema export is needed). The routes and the table do not exist on main, so each
// case fails on its own line (404s, missing table).

const FIXED = new Date("2026-03-10T12:00:00.000Z");
const AUDIO_BASE = "https://audio.example.test/audio";
const VOICE = "bs-BA-GoranNeural";

// ---- the in-test course ----------------------------------------------------------------------------------------
// Unit 1: s1 (the skill under test), s2 (its next skill, locked for a new learner). Unit 2: s3, and s4 which has no
// pool items. Every skill and the seven instructions are `reviewed`; a case changes pool rows with `setReview`.
// s1 has four words and one sentence (no other sentence anywhere, so the sentence has only its production kinds), so
// with `SESSION_NEW_ITEMS=6` the plan can hold every exercise type; with two words (`s1Words: 2`) and no sentence the
// 12 slots exhaust all kinds of the words, so the plan always shows en->bs choices drawn from the neighbours' words.
const S1 = "b31-s1";
const S2 = "b31-s2";
const S3 = "b31-s3";
const S4 = "b31-s4-empty";
const INSTRUCTION_KEYS = ["translate", "translate_sentence", "choose_word", "listen", "match", "build", "say"];

const WORDS: Record<string, { bs: string; en: string }[]> = {
  [S1]: [
    { bs: "kuća", en: "house" },
    { bs: "pas", en: "dog" },
    { bs: "mačka", en: "cat" },
    { bs: "riba", en: "fish" },
  ],
  [S2]: [
    { bs: "voda", en: "water" },
    { bs: "kruh", en: "bread" },
    { bs: "mlijeko", en: "milk" },
    { bs: "sir", en: "cheese" },
  ],
  [S3]: [
    { bs: "knjiga", en: "book" },
    { bs: "olovka", en: "pencil" },
  ],
  [S4]: [],
};

type CourseOptions = { s1Words?: number; s1Sentence?: boolean };

function course(o: CourseOptions = {}): { course: RawCourse; manifest: AudioManifest } {
  const manifest: AudioManifest = {};
  const vocabOf = (id: string) => {
    const list = id === S1 ? WORDS[id]!.slice(0, o.s1Words ?? 4) : WORDS[id]!;
    for (const w of list) manifest[`h-${w.bs}`] = { url: `${w.bs}.mp3`, text: w.bs, voice: VOICE };
    return list;
  };
  const sentence = { bs: "Imam psa.", en: "I have a dog.", words: [] as string[] };
  manifest["h-sentence"] = { url: "sentence.mp3", text: sentence.bs, voice: VOICE };
  const skill = (id: string, order: number) => ({
    id,
    order,
    title: id,
    titleEn: id,
    grammarTip: "tip",
    reviewStatus: "reviewed" as const,
    lessons: [{ id: `${id}-l1`, order: 1, title: "Lesson", exercises: [] }],
    vocab: vocabOf(id),
    sentences: id === S1 && (o.s1Sentence ?? true) ? [sentence] : [],
  });
  const unit = (id: string, order: number, skills: ReturnType<typeof skill>[]) => ({
    id,
    level: "A1",
    order,
    title: id,
    titleEn: id,
    theme: "t",
    skills,
  });
  const raw: RawCourse = {
    language: "bs",
    units: [unit("b31-u1", 1, [skill(S1, 1), skill(S2, 2)]), unit("b31-u2", 2, [skill(S3, 1), skill(S4, 2)])],
    instructions: {
      reviewStatus: "reviewed",
      items: Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, { bs: `bs ${k}`, en: `en ${k}` }])),
    },
  };
  return { course: raw, manifest };
}

// ---- the app, the learners, the session readers ----------------------------------------------------------------
const rowsOf = (res: unknown) => (res as { rows: Record<string, unknown>[] }).rows;
const settingsOf = (env: Record<string, string> = {}): LearningSettings =>
  loadLearningSettings({ SESSION_NEW_ITEMS: "6", ...env });

interface Ctx {
  handle: DbHandle;
  app: FastifyInstance;
  settings: LearningSettings;
}
let ctx: Ctx | undefined;
const extraApps: FastifyInstance[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED);
});

afterEach(async () => {
  vi.useRealTimers();
  for (const a of extraApps.splice(0)) await a.close();
  await ctx?.app?.close();
  await ctx?.handle.close();
  ctx = undefined;
});

/** The app under test with `learningSettings` (not yet in BuildAppOptions on main: passed through a variable). */
function buildWith(handle: DbHandle, settings: LearningSettings): FastifyInstance {
  const options = { logger: false, learningSettings: settings };
  return buildApp({ db: handle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() }, options as BuildAppOptions);
}

async function boot(o: CourseOptions & { env?: Record<string, string> } = {}): Promise<Ctx> {
  const handle = await createTestDb();
  const settings = settingsOf(o.env);
  const app = buildWith(handle, settings);
  await app.ready();
  const { course: raw, manifest } = course(o);
  await seedCourse(handle.db, raw, manifest, { audioBaseUrl: AUDIO_BASE });
  ctx = { handle, app, settings };
  return ctx;
}

let userCount = 0;
async function signUp(app: FastifyInstance): Promise<{ userId: string; token: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `b31-learner-${++userCount}@example.com`, password: "password1" },
  });
  const body = res.json() as { user: { id: string }; accessToken: string };
  return { userId: body.user.id, token: body.accessToken };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

type Exercise = { id: string; index: number; type: string; payload: Record<string, any>; itemIds: string[] };
type Session = {
  id: string;
  kind: string;
  skillId: string | null;
  reviewStatus: string;
  exercises: Exercise[];
  answers: { index: number; correct: boolean }[];
  completedAt: string | null;
};

const NO_BODY = Symbol("no body");
async function press(app: FastifyInstance, token: string | undefined, payload: unknown = { skillId: S1 }) {
  return app.inject({
    method: "POST",
    url: "/api/sessions",
    ...(token ? { headers: auth(token) } : {}),
    ...(payload === NO_BODY ? {} : { payload: payload as Record<string, unknown> }),
  });
}

async function create(c: Ctx, token: string, skillId = S1): Promise<Session> {
  const res = await press(c.app, token, { skillId });
  expect(res.statusCode).toBe(201);
  return (res.json() as { session: Session }).session;
}

async function read(c: Ctx, token: string | undefined, id: string) {
  return c.app.inject({
    method: "GET",
    url: `/api/sessions/${id}`,
    ...(token ? { headers: auth(token) } : {}),
  });
}

/** Presses until the plan holds every exercise type (a new session per press); for cases that need all of them. */
async function createWithAllTypes(c: Ctx, token: string, skillId = S1): Promise<Session> {
  const want = ["multiple_choice", "listen_choose", "word_bank", "match_pairs", "speak"];
  for (let i = 0; i < 40; i++) {
    const s = await create(c, token, skillId);
    const types = new Set(s.exercises.map((e) => e.type));
    if (want.every((t) => types.has(t))) return s;
  }
  throw new Error("no session with every exercise type in 40 presses");
}

async function countSessions(c: Ctx): Promise<number> {
  return Number(rowsOf(await c.handle.db.execute(sql`select count(*)::int as n from learning_sessions`))[0]!.n);
}

/** The stored row's seed, read with raw SQL. */
async function storedSeed(c: Ctx, id: string): Promise<number> {
  const rows = rowsOf(await c.handle.db.execute(sql`select seed from learning_sessions where id = ${id}`));
  expect(rows).toHaveLength(1);
  return Number(rows[0]!.seed);
}

/** B30 re-run on the same inputs as the route's: the pool rows, a new learner's empty memory, the settings, the fixed time. */
async function planOf(c: Ctx, skillId: string, seed: number) {
  const rows = (await c.handle.db.select().from(poolItems)) as unknown as PoolItem[];
  const pool = new Map<string, PoolItem[]>();
  for (const r of rows) if (r.skillId !== null) pool.set(r.skillId, [...(pool.get(r.skillId) ?? []), r]);
  const skillRows = rowsOf(
    await c.handle.db.execute(
      sql`select s.id as id from skills s join units u on u.id = s.unit_id order by u.order_index, s.order_index`,
    ),
  );
  return assembleSession({
    skillId,
    pool,
    skillOrder: skillRows.map((r) => String(r.id)),
    instructions: rows.filter((r) => r.kind === "instruction"),
    memory: new Map(),
    reviewCandidates: [],
    settings: c.settings,
    now: new Date(FIXED),
    seed,
  });
}

/** What a session's exercises are: the plan's, with ids `<sessionId>:<index>` and no template kind or sourceIds. */
const exercisesOf = (id: string, plan: Awaited<ReturnType<typeof planOf>>) =>
  JSON.parse(
    JSON.stringify(plan.map((e, i) => ({ id: `${id}:${i}`, index: i, type: e.type, payload: e.payload, itemIds: e.itemIds }))),
  ) as Exercise[];

async function setReview(c: Ctx, where: "all" | "instructions" | { skillId: string }, status: "reviewed" | "unreviewed") {
  const db = c.handle.db;
  if (where === "all") await db.execute(sql`update pool_items set review_status = ${status}`);
  else if (where === "instructions") await db.execute(sql`update pool_items set review_status = ${status} where kind = 'instruction'`);
  else await db.execute(sql`update pool_items set review_status = ${status} where skill_id = ${where.skillId}`);
}

async function unlock(c: Ctx, userId: string, skillId: string) {
  await c.handle.db.insert(userSkillProgress).values({ userId, skillId, crownLevel: 0, unlocked: true });
}

/** An answer_results row as the answers route will write it (B26): used here to give GET answers to list. */
async function insertResult(c: Ctx, userId: string, sessionId: string, index: number, correct: boolean) {
  const exId = `${sessionId}:${index}`;
  await c.handle.db.execute(sql`
    insert into answer_results (id, user_id, exercise_id, session_id, item_ids, item_correct, correct, answer)
    values (${`b31-ar-${sessionId}-${index}`}, ${userId}, ${exId}, ${sessionId}, ${JSON.stringify([])}::jsonb, null, ${correct}, ${JSON.stringify({})}::jsonb)`);
}

// ---- B31-AC-1 ----------------------------------------------------------------------------------------------------
describe("B31 create", () => {
  it("B31-AC-1: a new learner's session of the first skill is 201 with an id, kind skill, completedAt null, answers [] and exercises <id>:<index>", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const res = await press(c.app, token);
    expect(res.statusCode).toBe(201);
    const { session } = res.json() as { session: Session };
    expect(typeof session.id).toBe("string");
    expect(session.id.length).toBeGreaterThan(0);
    expect(session.kind).toBe("skill");
    expect(session.skillId).toBe(S1);
    expect(session.completedAt).toBeNull();
    expect(session.answers).toEqual([]);
    expect(["reviewed", "unreviewed"]).toContain(session.reviewStatus);
    expect(session.exercises.length).toBeGreaterThan(0);
    session.exercises.forEach((e, i) => {
      expect(e.id).toBe(`${session.id}:${i}`);
      expect(e.index).toBe(i);
      expect(typeof e.payload.prompt).toBe("string");
      expect(Array.isArray(e.itemIds)).toBe(true);
    });
    expect(await countSessions(c)).toBe(1);
    const rows = rowsOf(await c.handle.db.execute(sql`select user_id, skill_id, kind, result, completed_at from learning_sessions`));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ skill_id: S1, kind: "skill", result: null, completed_at: null });
  });

  it("B31-AC-1: the exercises equal assembleSession re-run on the same inputs with the row's stored seed and the same fixed time, every type among them", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const session = await createWithAllTypes(c, token);
    const seed = await storedSeed(c, session.id);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThanOrEqual(4294967295);
    const plan = await planOf(c, S1, seed);
    expect(plan.length).toBe(session.exercises.length);
    expect(session.exercises).toEqual(exercisesOf(session.id, plan));
    // the plan's types and the exercises' types agree, and every payload carries the fields it shows today
    expect(session.exercises.map((e) => e.type)).toEqual(plan.map((e) => e.type));
    for (const e of session.exercises) {
      if (e.type === "match_pairs") expect(e.payload.pairs).toHaveLength(4);
      else if (e.type === "speak") expect(typeof e.payload.targetPhrase).toBe("string");
      else {
        expect(typeof e.payload.answer).toBe("string");
        expect(Array.isArray(e.payload.choices)).toBe(true);
      }
    }
  });

  it("B31-AC-1: the reply carries no seed, no template kind and no sourceIds", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const res = await press(c.app, token);
    expect(res.statusCode).toBe(201);
    const body = res.json() as { session: Session };
    expect(Object.keys(body)).toEqual(["session"]);
    expect(Object.keys(body.session).sort()).toEqual(
      ["answers", "completedAt", "exercises", "id", "kind", "reviewStatus", "skillId"].sort(),
    );
    for (const e of body.session.exercises) expect(Object.keys(e).sort()).toEqual(["id", "index", "itemIds", "payload", "type"]);
    expect(res.body).not.toContain("seed");
    expect(res.body).not.toContain("sourceIds");
    for (const k of KINDS) if (k.kind !== "match") expect(res.body).not.toContain(k.kind);
    expect(res.body).not.toMatch(/"kind":"(word|sentence)_/);
  });

  it("B31-AC-1: two presses give two sessions, each stored with its own plan", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const a = await create(c, token);
    const b = await create(c, token);
    expect(a.id).not.toBe(b.id);
    expect(await countSessions(c)).toBe(2);
    for (const s of [a, b]) {
      expect(s.exercises.map((e) => e.id)).toEqual(s.exercises.map((_, i) => `${s.id}:${i}`));
      expect(s.exercises).toEqual(exercisesOf(s.id, await planOf(c, S1, await storedSeed(c, s.id))));
    }
  });

  it("B31-AC-1: a body without a non-empty string skillId is 400 and stores nothing", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    for (const payload of [{}, { skillId: "" }, { skillId: 7 }, { skillId: [S1] }, { skillId: null }, { other: S1 }, NO_BODY]) {
      const res = await press(c.app, token, payload);
      expect(res.statusCode, String(JSON.stringify(payload))).toBe(400);
    }
    expect(await countSessions(c)).toBe(0);
  });

  it("B31-AC-1: without a token it is 401, even for a body that is not valid, and stores nothing", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    expect((await press(c.app, undefined, { skillId: S1 })).statusCode).toBe(401);
    expect((await press(c.app, undefined, {})).statusCode).toBe(401);
    expect((await press(c.app, "not-a-token", { skillId: S1 })).statusCode).toBe(401);
    expect(await countSessions(c)).toBe(0);
    expect((await press(c.app, token)).statusCode).toBe(201);
  });

  it("B31-AC-1: a locked skill is 403 until it is unlocked, an unknown skill 404, a skill without pool items 409; none is stored", async () => {
    const c = await boot();
    const { userId, token } = await signUp(c.app);
    expect((await press(c.app, token, { skillId: S2 })).statusCode).toBe(403);
    expect((await press(c.app, token, { skillId: S3 })).statusCode).toBe(403);
    expect((await press(c.app, token, { skillId: "b31-no-such-skill" })).statusCode).toBe(404);
    await unlock(c, userId, S4);
    expect((await press(c.app, token, { skillId: S4 })).statusCode).toBe(409);
    expect(await countSessions(c)).toBe(0);
    await unlock(c, userId, S2);
    const res = await press(c.app, token, { skillId: S2 });
    expect(res.statusCode).toBe(201);
    expect((res.json() as { session: Session }).session.skillId).toBe(S2);
    expect(await countSessions(c)).toBe(1);
  });
});

// ---- B31-AC-2 ----------------------------------------------------------------------------------------------------
describe("B31 same session", () => {
  it("B31-AC-2: GET gives the stored plan unchanged, twice, as the press returned it", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const created = await create(c, token);
    const first = await read(c, token, created.id);
    const second = await read(c, token, created.id);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    const a = (first.json() as { session: Session }).session;
    const b = (second.json() as { session: Session }).session;
    expect(a).toEqual(created);
    expect(b).toEqual(created);
    expect(a.exercises).toEqual(exercisesOf(created.id, await planOf(c, S1, await storedSeed(c, created.id))));
    expect(Object.keys(first.json() as object)).toEqual(["session"]);
    expect(first.body).not.toContain("seed");
    expect(first.body).not.toContain("sourceIds");
    for (const k of KINDS) if (k.kind !== "match") expect(first.body).not.toContain(k.kind);
  });

  it("B31-AC-2: after answers it lists them in index order, with completedAt once completed, and not another session's", async () => {
    const c = await boot();
    const { userId, token } = await signUp(c.app);
    const created = await create(c, token);
    const other = await create(c, token);
    await insertResult(c, userId, created.id, 2, false);
    await insertResult(c, userId, created.id, 0, true);
    await insertResult(c, userId, other.id, 1, true);
    const mid = (await read(c, token, created.id)).json() as { session: Session };
    expect(mid.session.answers).toEqual([
      { index: 0, correct: true },
      { index: 2, correct: false },
    ]);
    expect(mid.session.completedAt).toBeNull();
    expect(mid.session.exercises).toEqual(created.exercises);
    await c.handle.db.execute(sql`update learning_sessions set completed_at = '2026-03-10T12:30:00Z' where id = ${created.id}`);
    const done = (await read(c, token, created.id)).json() as { session: Session };
    expect(done.session.completedAt).not.toBeNull();
    expect(new Date(done.session.completedAt!).toISOString()).toBe("2026-03-10T12:30:00.000Z");
    expect(done.session.answers).toEqual(mid.session.answers);
    expect(done.session.exercises).toEqual(created.exercises);
    const untouched = (await read(c, token, other.id)).json() as { session: Session };
    expect(untouched.session.answers).toEqual([{ index: 1, correct: true }]);
    expect(untouched.session.completedAt).toBeNull();
  });

  it("B31-AC-2: another learner's session and an unknown id are 404", async () => {
    const c = await boot();
    const owner = await signUp(c.app);
    const stranger = await signUp(c.app);
    const created = await create(c, owner.token);
    expect((await read(c, owner.token, created.id)).statusCode).toBe(200);
    expect((await read(c, stranger.token, created.id)).statusCode).toBe(404);
    expect((await read(c, owner.token, "b31-no-such-session")).statusCode).toBe(404);
    expect((await read(c, owner.token, `${created.id}:0`)).statusCode).toBe(404);
  });
});

// ---- B31-AC-7 ----------------------------------------------------------------------------------------------------
describe("B31 review status", () => {
  /** The ids a plan shows: itemIds and sourceIds of every exercise. */
  const shown = (plan: Awaited<ReturnType<typeof planOf>>) => new Set(plan.flatMap((e) => [...e.itemIds, ...e.sourceIds]));

  it("B31-AC-7: with the skill, its neighbours and the instructions reviewed the session is reviewed, as created and as read", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const s = await create(c, token);
    expect(s.reviewStatus).toBe("reviewed");
    expect(((await read(c, token, s.id)).json() as { session: Session }).session.reviewStatus).toBe("reviewed");
  });

  it("B31-AC-7: with the instructions not reviewed the session is unreviewed (its prompts use them), and reviewed again once they are", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    await setReview(c, "instructions", "unreviewed");
    const s = await create(c, token);
    expect(s.reviewStatus).toBe("unreviewed");
    expect(((await read(c, token, s.id)).json() as { session: Session }).session.reviewStatus).toBe("unreviewed");
    await setReview(c, "instructions", "reviewed");
    expect(((await read(c, token, s.id)).json() as { session: Session }).session.reviewStatus).toBe("reviewed");
  });

  it("B31-AC-7: a session of an unreviewed skill's items is unreviewed even with the neighbours and instructions reviewed", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    await setReview(c, { skillId: S1 }, "unreviewed");
    expect((await create(c, token)).reviewStatus).toBe("unreviewed");
  });

  it("B31-AC-7: neighbours not reviewed whose words the plan does not show leave the session reviewed", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    await setReview(c, { skillId: S2 }, "unreviewed");
    await setReview(c, { skillId: S3 }, "unreviewed");
    const s = await create(c, token);
    const plan = await planOf(c, S1, await storedSeed(c, s.id));
    const ids = shown(plan);
    for (const id of ids) expect(id.startsWith(`${S2}-`) || id.startsWith(`${S3}-`), id).toBe(false);
    expect(s.reviewStatus).toBe("reviewed");
  });

  it("B31-AC-7: a plan that shows an en->bs choice of an unreviewed neighbour's word is unreviewed, reviewed when the neighbour is", async () => {
    const c = await boot({ s1Words: 2, s1Sentence: false });
    const { token } = await signUp(c.app);
    const reviewed = await create(c, token);
    {
      const plan = await planOf(c, S1, await storedSeed(c, reviewed.id));
      const neighbourChoice = plan.find(
        (e) => e.type === "multiple_choice" && e.payload.translationDirection === "en->bs" && e.sourceIds.some((i) => i.startsWith(`${S2}-`)),
      );
      expect(neighbourChoice, "the fixture's plan shows an en->bs choice with a neighbour's word").toBeDefined();
    }
    expect(reviewed.reviewStatus).toBe("reviewed");
    await setReview(c, { skillId: S2 }, "unreviewed");
    const after = await create(c, token);
    expect(after.reviewStatus).toBe("unreviewed");
    expect(((await read(c, token, reviewed.id)).json() as { session: Session }).session.reviewStatus).toBe("unreviewed");
    await setReview(c, { skillId: S2 }, "reviewed");
    expect((await create(c, token)).reviewStatus).toBe("reviewed");
  });

  it("B31-AC-7: an id of the plan without a pool row makes the session unreviewed", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    const s = await create(c, token);
    expect(s.reviewStatus).toBe("reviewed");
    const plan = await planOf(c, S1, await storedSeed(c, s.id));
    const source = plan.flatMap((e) => e.sourceIds).find((i) => i.startsWith("instruction-"))!;
    expect(source).toBeDefined();
    await c.handle.db.execute(sql`delete from pool_items where id = ${source}`);
    expect(((await read(c, token, s.id)).json() as { session: Session }).session.reviewStatus).toBe("unreviewed");
    const item = plan[0]!.itemIds[0]!;
    await c.handle.db.execute(sql`delete from pool_items where id = ${item}`);
    expect(((await read(c, token, s.id)).json() as { session: Session }).session.reviewStatus).toBe("unreviewed");
  });
});

// ---- B31-AC-6 ----------------------------------------------------------------------------------------------------
describe("B31 lesson mode", () => {
  it("B31-AC-6: GET /api/courses answers lessonMode fixed and sessions with the learningSettings of each mode, and the session routes answer in both", async () => {
    const c = await boot();
    const { token } = await signUp(c.app);
    for (const mode of ["fixed", "sessions"] as const) {
      const app = buildWith(c.handle, settingsOf({ LESSON_MODE: mode }));
      extraApps.push(app);
      await app.ready();
      const courses = await app.inject({ method: "GET", url: "/api/courses", headers: auth(token) });
      expect(courses.statusCode, mode).toBe(200);
      const body = courses.json() as { lessonMode: string; courses: unknown[] };
      expect(body.lessonMode, mode).toBe(mode);
      expect(Array.isArray(body.courses)).toBe(true);
      expect(body.courses.length).toBeGreaterThan(0);
      const res = await press(app, token);
      expect(res.statusCode, mode).toBe(201);
      const { session } = res.json() as { session: Session };
      const got = await app.inject({ method: "GET", url: `/api/sessions/${session.id}`, headers: auth(token) });
      expect(got.statusCode, mode).toBe(200);
      expect((got.json() as { session: Session }).session).toEqual(session);
    }
  });

  it("B31-AC-6: buildApp reads the settings once: a later change of process.env changes nothing", async () => {
    const handle = await createTestDb();
    ctx = { handle, app: undefined as unknown as FastifyInstance, settings: settingsOf() };
    const before = process.env.LESSON_MODE;
    try {
      process.env.LESSON_MODE = "sessions";
      const app = buildApp({ db: handle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
      extraApps.push(app);
      await app.ready();
      process.env.LESSON_MODE = "fixed";
      const { token } = await signUp(app);
      const res = await app.inject({ method: "GET", url: "/api/courses", headers: auth(token) });
      expect((res.json() as { lessonMode: string }).lessonMode).toBe("sessions");
    } finally {
      if (before === undefined) delete process.env.LESSON_MODE;
      else process.env.LESSON_MODE = before;
    }
  });

  it("B31-AC-6: buildApp with SESSION_LENGTH=0 in process.env and no learningSettings throws naming it", async () => {
    const handle = await createTestDb();
    ctx = { handle, app: undefined as unknown as FastifyInstance, settings: settingsOf() };
    const before = process.env.SESSION_LENGTH;
    try {
      process.env.SESSION_LENGTH = "0";
      expect(() => buildApp({ db: handle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() })).toThrow(/SESSION_LENGTH/);
    } finally {
      if (before === undefined) delete process.env.SESSION_LENGTH;
      else process.env.SESSION_LENGTH = before;
    }
  });
});

// =====================================================================================================================
// Slice 2: answers, complete, skill completion (B31-AC-3, B31-AC-4, B31-AC-5) and the AC-1 memory case.
// Fixtures: answers are built from a stored exercise's payload; a speak's attempt is a pronunciation_attempts row
// written directly (as B08's route would); a plan is edited with raw SQL where a case needs several exercises of one
// type (the route grades against the stored plan, so an edited stored plan is what it must follow).
// =====================================================================================================================
type Reply = { correct: boolean; expected: unknown };
type Answer = Record<string, unknown>;
type CompleteReply = {
  stats: { xp: number; hearts: number; streak: number };
  passed: boolean;
  correct: number;
  wrong: number;
  total: number;
  skillComplete: boolean;
  crownLevel: number;
  unlockedSkillIds: string[];
};
type Learner = { userId: string; token: string };

const DAY = 86_400_000;
const MIN = 60_000;

async function postAnswer(c: Ctx, token: string | undefined, sessionId: string, body: unknown) {
  return c.app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/answers`,
    ...(token ? { headers: auth(token) } : {}),
    payload: body as Record<string, unknown>,
  });
}

async function postComplete(c: Ctx, token: string | undefined, sessionId: string) {
  return c.app.inject({
    method: "POST",
    url: `/api/sessions/${sessionId}/complete`,
    ...(token ? { headers: auth(token) } : {}),
  });
}

let attemptSeq = 0;
/** A pronunciation_attempts row as B08's route writes it. */
async function addAttempt(c: Ctx, userId: string, exerciseId: string | null, phrase: string, score: number, at: Date) {
  await c.handle.db.execute(sql`
    insert into pronunciation_attempts (id, user_id, exercise_id, target_phrase, transcript, score, per_word, created_at)
    values (${`b31-pa-${++attemptSeq}`}, ${userId}, ${exerciseId}, ${phrase}, ${phrase}, ${score}, ${JSON.stringify([])}::jsonb, ${at.toISOString()}::timestamptz)`);
}

/** Edits the stored plan with `edit` and returns the session as the API now reads it. */
async function craft(c: Ctx, token: string, session: Session, edit: (plan: any[]) => void): Promise<Session> {
  const rows = rowsOf(await c.handle.db.execute(sql`select plan from learning_sessions where id = ${session.id}`));
  const raw = rows[0]!.plan;
  const plan = (typeof raw === "string" ? JSON.parse(raw) : raw) as any[];
  edit(plan);
  await c.handle.db.execute(sql`update learning_sessions set plan = ${JSON.stringify(plan)}::jsonb where id = ${session.id}`);
  return ((await read(c, token, session.id)).json() as { session: Session }).session;
}

const jsonOf = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

async function resultRows(c: Ctx, sessionId: string) {
  const rows = rowsOf(
    await c.handle.db.execute(
      sql`select user_id, exercise_id, session_id, item_ids, item_correct, correct, answer, answered_at from answer_results where session_id = ${sessionId}`,
    ),
  );
  return new Map(
    rows.map((r) => [
      String(r.exercise_id),
      {
        userId: String(r.user_id),
        sessionId: String(r.session_id),
        itemIds: jsonOf(r.item_ids) as string[],
        itemCorrect: jsonOf(r.item_correct) as boolean[] | null,
        correct: r.correct as boolean,
        answer: jsonOf(r.answer),
        answeredAt: r.answered_at as Date | string,
      },
    ]),
  );
}

async function memoryOf(c: Ctx, userId: string) {
  const rows = rowsOf(
    await c.handle.db.execute(
      sql`select item_id, strength, recent, last_seen, next_due from learner_items where user_id = ${userId}`,
    ),
  );
  return new Map(
    rows.map((r) => [
      String(r.item_id),
      {
        strength: Number(r.strength),
        recent: String(r.recent),
        lastSeen: new Date(r.last_seen as string | Date).toISOString(),
        nextDue: new Date(r.next_due as string | Date).toISOString(),
      },
    ]),
  );
}

async function statsOf(c: Ctx, userId: string) {
  const r = rowsOf(
    await c.handle.db.execute(sql`select xp, streak, hearts, hearts_updated_at, last_active from user_stats where user_id = ${userId}`),
  )[0]!;
  return {
    xp: Number(r.xp),
    streak: Number(r.streak),
    hearts: Number(r.hearts),
    heartsUpdatedAt: r.hearts_updated_at ? new Date(r.hearts_updated_at as string | Date).toISOString() : null,
    lastActive: r.last_active ? new Date(r.last_active as string | Date).toISOString() : null,
  };
}

async function crownOf(c: Ctx, userId: string, skillId: string) {
  const r = rowsOf(
    await c.handle.db.execute(
      sql`select crown_level, unlocked from user_skill_progress where user_id = ${userId} and skill_id = ${skillId}`,
    ),
  )[0];
  return r ? { crown: Number(r.crown_level), unlocked: r.unlocked as boolean } : undefined;
}

async function wordIds(c: Ctx, skillId = S1) {
  const rows = rowsOf(await c.handle.db.execute(sql`select id, bs from pool_items where skill_id = ${skillId} and kind = 'word'`));
  return { ids: rows.map((r) => String(r.id)), bsOf: new Map(rows.map((r) => [String(r.id), String(r.bs)])) };
}

/** A fixed lesson's (or any non-session) recorded result, as B26 writes it. */
let fixedSeq = 0;
async function insertFixed(c: Ctx, userId: string, itemIds: string[], correct: boolean, itemCorrect: boolean[] | null = null) {
  await c.handle.db.execute(sql`
    insert into answer_results (id, user_id, exercise_id, session_id, item_ids, item_correct, correct, answer)
    values (${`b31-fixed-${++fixedSeq}`}, ${userId}, ${`b31-fixed-ex-${fixedSeq}`}, null, ${JSON.stringify(itemIds)}::jsonb,
      ${itemCorrect === null ? null : JSON.stringify(itemCorrect)}::jsonb, ${correct}, null)`);
}

// ---- answers built from a payload --------------------------------------------------------------------------------
type Pair = { bs: string; en: string };
const pairsOf = (e: Exercise) => e.payload.pairs as Pair[];

/** The match attempts: all right; a wrong attempt first on `bs`; or `bs` right first and then once more wrong. */
function attemptsOf(e: Exercise, kind: "right" | "wrongFirst" | "retryWrong", bs?: string): Pair[] {
  const pairs = pairsOf(e).map((p) => ({ bs: p.bs, en: p.en }));
  if (kind === "right") return pairs;
  const target = pairs.find((p) => p.bs === bs)!;
  const other = pairs.find((p) => p.bs !== bs)!;
  if (kind === "wrongFirst") return [{ bs: target.bs, en: other.en }, ...pairs];
  return [target, { bs: target.bs, en: other.en }, ...pairs.filter((p) => p !== target)];
}

/** An answer body for `e`, right or wrong; a right speak first gets its attempt (score 85, a minute before). */
async function answerFor(c: Ctx, userId: string, e: Exercise, right: boolean): Promise<Answer> {
  const p = e.payload;
  switch (e.type) {
    case "multiple_choice":
    case "listen_choose":
      return { choice: right ? p.answer : (p.choices as string[]).find((x) => x !== p.answer)! };
    case "word_bank":
      return { tiles: right ? String(p.answer).split(" ") : [...String(p.answer).split(" "), "extra"] };
    case "match_pairs":
      return { attempts: right ? attemptsOf(e, "right") : attemptsOf(e, "wrongFirst", pairsOf(e)[0]!.bs) };
    case "speak":
      if (right) await addAttempt(c, userId, e.id, p.targetPhrase, 85, new Date(Date.now() - MIN));
      return {};
  }
  throw new Error(`unknown type ${e.type}`);
}

const expectedOf = (e: Exercise) =>
  e.type === "match_pairs" ? e.payload.pairs : e.type === "speak" ? e.payload.targetPhrase : e.payload.answer;

/** Answers every exercise of `session`, right where `right(e)` says so; returns the replies by index. */
async function answerAll(c: Ctx, u: Learner, session: Session, right: (e: Exercise) => boolean) {
  const replies: Reply[] = [];
  for (const e of session.exercises) {
    const res = await postAnswer(c, u.token, session.id, { index: e.index, answer: await answerFor(c, u.userId, e, right(e)) });
    expect(res.statusCode, `${e.type} #${e.index}`).toBe(200);
    replies[e.index] = res.json() as Reply;
  }
  return replies;
}

const first = (n: number) => (e: Exercise) => e.index < n;

async function learner(c: Ctx): Promise<Learner> {
  return signUp(c.app);
}

// ---- B31-AC-3: Grading -------------------------------------------------------------------------------------------
describe("B31 grading", () => {
  it("B31-AC-3: one exercise of each type answered right and then wrong gets the right verdicts and expected (answer, pairs, targetPhrase)", async () => {
    const c = await boot();
    const u = await learner(c);
    for (const right of [true, false]) {
      const s = await createWithAllTypes(c, u.token);
      const replies = await answerAll(c, u, s, () => right);
      const seen = new Set<string>();
      s.exercises.forEach((e) => {
        seen.add(e.type);
        expect(replies[e.index], `${e.type} #${e.index} ${right ? "right" : "wrong"}`).toEqual({ correct: right, expected: expectedOf(e) });
      });
      expect([...seen].sort()).toEqual(["listen_choose", "match_pairs", "multiple_choice", "speak", "word_bank"]);
      const stored = (await read(c, u.token, s.id)).json() as { session: Session };
      expect(stored.session.answers).toEqual(s.exercises.map((e) => ({ index: e.index, correct: right })));
    }
  });

  it("B31-AC-3: multiple choice and listen are right only when choice equals answer exactly", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    const choices = s.exercises.filter((e) => e.type === "multiple_choice" || e.type === "listen_choose");
    expect(choices.length).toBeGreaterThanOrEqual(2);
    const e = choices[0]!;
    const other = choices[1]!;
    const a = (await postAnswer(c, u.token, s.id, { index: e.index, answer: { choice: `${e.payload.answer} ` } })).json() as Reply;
    expect(a).toEqual({ correct: false, expected: e.payload.answer });
    const b = (await postAnswer(c, u.token, s.id, { index: other.index, answer: { choice: String(other.payload.answer).toUpperCase() + "x" } })).json() as Reply;
    expect(b.correct).toBe(false);
  });

  it("B31-AC-3: a word bank is right when the tiles joined by a space equal the answer, trimmed; case, diacritics and final punctuation count", async () => {
    const c = await boot();
    const u = await learner(c);
    const s0 = await createWithAllTypes(c, u.token);
    const bank = s0.exercises.find((e) => e.type === "word_bank")!;
    const answers = ["Šaljem đaka čaj.", "Šaljem đaka čaj.", "Šaljem đaka čaj.", "Šaljem đaka čaj.", "Šaljem đaka čaj. ", "Šaljem đaka čaj."];
    const s = await craft(c, u.token, s0, (plan) => {
      answers.forEach((a, i) => {
        plan[i] = JSON.parse(JSON.stringify(plan[bank.index]));
        plan[i].payload.answer = a;
      });
    });
    const cases: { tiles: string[]; correct: boolean; why: string }[] = [
      { tiles: ["Šaljem", "đaka", "čaj."], correct: true, why: "exact" },
      { tiles: ["šaljem", "đaka", "čaj."], correct: false, why: "other case" },
      { tiles: ["Šaljem", "đaka", "čaj"], correct: false, why: "without the final punctuation" },
      { tiles: ["Saljem", "daka", "caj."], correct: false, why: "without diacritics" },
      { tiles: ["", "Šaljem", "đaka", "čaj."], correct: true, why: "the answer's trailing blank and a leading blank tile are trimmed" },
      { tiles: ["Šaljem", "đaka", "čaj.", ""], correct: true, why: "a trailing blank tile is trimmed" },
    ];
    for (const [i, k] of cases.entries()) {
      const res = await postAnswer(c, u.token, s.id, { index: i, answer: { tiles: k.tiles } });
      expect(res.statusCode, k.why).toBe(200);
      expect(res.json(), k.why).toEqual({ correct: k.correct, expected: answers[i] });
    }
    // the real plan's word bank: right words in other case, and without the final punctuation, are wrong
    const s2 = await createWithAllTypes(c, u.token);
    const real = s2.exercises.find((e) => e.type === "word_bank")!;
    const words = String(real.payload.answer).split(" ");
    const lower = await postAnswer(c, u.token, s2.id, { index: real.index, answer: { tiles: words.map((w) => w.toLowerCase()) } });
    expect((lower.json() as Reply).correct).toBe(String(real.payload.answer) === String(real.payload.answer).toLowerCase());
    const s3 = await createWithAllTypes(c, u.token);
    const real3 = s3.exercises.find((e) => e.type === "word_bank")!;
    const w3 = String(real3.payload.answer).split(" ");
    w3[w3.length - 1] = w3[w3.length - 1]!.replace(/[.!?]$/, "");
    const noDot = await postAnswer(c, u.token, s3.id, { index: real3.index, answer: { tiles: w3 } });
    expect((noDot.json() as Reply).correct).toBe(false);
  });

  it("B31-AC-3: a match pairs with one wrong attempt is wrong, records item_correct with that word's first attempt false and the others true, and updates each word's memory with its own result", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    const m = s.exercises.find((e) => e.type === "match_pairs")!;
    const { bsOf } = await wordIds(c);
    const wrongBs = pairsOf(m)[2]!.bs;
    const attempts = attemptsOf(m, "wrongFirst", wrongBs);
    const res = await postAnswer(c, u.token, s.id, { index: m.index, answer: { attempts } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ correct: false, expected: m.payload.pairs });
    const row = (await resultRows(c, s.id)).get(m.id)!;
    expect(row.correct).toBe(false);
    expect(row.itemIds).toEqual(m.itemIds);
    expect(row.itemCorrect).toEqual(m.itemIds.map((id) => bsOf.get(id) !== wrongBs));
    expect(row.itemCorrect!.filter((x) => !x)).toHaveLength(1);
    const memory = await memoryOf(c, u.userId);
    expect([...memory.keys()].sort()).toEqual([...m.itemIds].sort());
    for (const id of m.itemIds) {
      const wrong = bsOf.get(id) === wrongBs;
      expect(memory.get(id), id).toMatchObject(wrong ? { strength: 1, recent: "0" } : { strength: 2, recent: "1" });
    }
  });

  it("B31-AC-3: a word's result is its first attempt: a later wrong retry of a first-right word leaves it right, the match itself wrong; the order of item_correct is item_ids", async () => {
    const c = await boot();
    const u = await learner(c);
    const s0 = await createWithAllTypes(c, u.token);
    const m = s0.exercises.find((e) => e.type === "match_pairs")!;
    const { bsOf } = await wordIds(c);
    const target = pairsOf(m)[1]!.bs;
    const s = await craft(c, u.token, s0, (plan) => {
      for (const i of [0, 1, 2, 3, 4]) plan[i] = JSON.parse(JSON.stringify(plan[m.index]));
      plan[4].itemIds = [...plan[4].itemIds].reverse(); // item_correct follows item_ids, not the pairs' order
    });
    // 0: a wrong retry after a right first attempt; 1: a wrong first attempt then right; 2: all right
    // 3: the first attempt of the word is wrong and a second wrong attempt follows
    const bodies: Answer[] = [
      { attempts: attemptsOf(m, "retryWrong", target) },
      { attempts: attemptsOf(m, "wrongFirst", target) },
      { attempts: attemptsOf(m, "right") },
      { attempts: [...attemptsOf(m, "wrongFirst", target), { bs: target, en: pairsOf(m).find((p) => p.bs !== target)!.en }] },
      { attempts: attemptsOf(m, "wrongFirst", target) },
    ];
    const expected = [
      { correct: false, ic: (b: string) => true },
      { correct: false, ic: (b: string) => b !== target },
      { correct: true, ic: (b: string) => true },
      { correct: false, ic: (b: string) => b !== target },
      { correct: false, ic: (b: string) => b !== target },
    ];
    for (const [i, body] of bodies.entries()) {
      const res = await postAnswer(c, u.token, s.id, { index: i, answer: body });
      expect(res.json(), `case ${i}`).toEqual({ correct: expected[i]!.correct, expected: m.payload.pairs });
      const row = (await resultRows(c, s.id)).get(`${s.id}:${i}`)!;
      expect(row.correct, `case ${i}`).toBe(expected[i]!.correct);
      const ids = i === 4 ? [...m.itemIds].reverse() : m.itemIds;
      expect(row.itemIds, `case ${i}`).toEqual(ids);
      expect(row.itemCorrect, `case ${i}`).toEqual(ids.map((id) => expected[i]!.ic(bsOf.get(id)!)));
    }
  });

  it("B31-AC-3: a speak exercise is right after an attempt scored 60 on its id and targetPhrase, wrong without one, wrong at 59, wrong when the only attempt came after the post", async () => {
    const c = await boot();
    const u = await learner(c);
    const stranger = await learner(c);
    const s0 = await createWithAllTypes(c, u.token);
    const sp = s0.exercises.find((e) => e.type === "speak")!;
    const phrase = String(sp.payload.targetPhrase);
    const s = await craft(c, u.token, s0, (plan) => {
      for (let i = 0; i < 11; i++) plan[i] = JSON.parse(JSON.stringify(plan[sp.index]));
    });
    const before = new Date(Date.now() - 5 * MIN);
    const sooner = new Date(Date.now() - 4 * MIN);
    const after = new Date(Date.now() + MIN);
    const id = (i: number) => `${s.id}:${i}`;
    // 0: score 60 -> right; 1: 59 -> wrong; 2: none -> wrong; 3: only after the post -> wrong
    await addAttempt(c, u.userId, id(0), phrase, 60, before);
    await addAttempt(c, u.userId, id(1), phrase, 59, before);
    await addAttempt(c, u.userId, id(3), phrase, 100, after);
    // 4: older 100 then newer 40 -> the latest counts: wrong; 5: older 40 then newer 80 -> right
    await addAttempt(c, u.userId, id(4), phrase, 100, before);
    await addAttempt(c, u.userId, id(4), phrase, 40, sooner);
    await addAttempt(c, u.userId, id(5), phrase, 40, before);
    await addAttempt(c, u.userId, id(5), phrase, 80, sooner);
    // 6: a perfect attempt on another exercise id -> wrong; 7: the same id with another phrase -> wrong
    await addAttempt(c, u.userId, id(10), phrase, 100, before);
    await addAttempt(c, u.userId, id(6 + 4), phrase, 100, before);
    await addAttempt(c, u.userId, id(7), `${phrase} xx`, 100, before);
    // 8: another learner's perfect attempt -> wrong; 9: before 80, after 30: the latest before the post counts -> right
    await addAttempt(c, stranger.userId, id(8), phrase, 100, before);
    await addAttempt(c, u.userId, id(9), phrase, 80, before);
    await addAttempt(c, u.userId, id(9), phrase, 30, after);
    // 10 has the perfect attempt added above (so 6 has none) and 10 is right
    const want = [true, false, false, false, false, true, false, false, false, true, true];
    for (const [i, right] of want.entries()) {
      const res = await postAnswer(c, u.token, s.id, { index: i, answer: {} });
      expect(res.statusCode, `speak #${i}`).toBe(200);
      expect(res.json(), `speak #${i}`).toEqual({ correct: right, expected: phrase });
    }
  });

  it("B31-AC-3: a speak attempt made through POST /api/pronunciation on the exercise id counts when it scores 60 or more", async () => {
    const handle = await createTestDb();
    const settings = settingsOf();
    const phraseApp = buildApp(
      { db: handle.db, transcriber: fakeTranscriber("Imam psa"), minter: fakeMinter() },
      { logger: false, learningSettings: settings } as BuildAppOptions,
    );
    await phraseApp.ready();
    const { course: raw, manifest } = course();
    await seedCourse(handle.db, raw, manifest, { audioBaseUrl: AUDIO_BASE });
    ctx = { handle, app: phraseApp, settings };
    const u = await signUp(phraseApp);
    const s0 = await createWithAllTypes(ctx, u.token);
    const sp = s0.exercises.find((e) => e.type === "speak")!;
    const s = await craft(ctx, u.token, s0, (plan) => {
      plan[sp.index].payload.targetPhrase = "Imam psa";
    });
    vi.setSystemTime(new Date(FIXED.getTime() + MIN));
    const boundary = "b31boundary";
    const part = (name: string, value: string) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const body =
      part("exerciseId", sp.id.replace(s0.id, s.id)) +
      part("targetPhrase", "Imam psa") +
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\nabc\r\n--${boundary}--\r\n`;
    const up = await phraseApp.inject({
      method: "POST",
      url: "/api/pronunciation",
      headers: { ...auth(u.token), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(up.statusCode).toBe(200);
    expect((up.json() as { score: number }).score).toBeGreaterThanOrEqual(60);
    vi.setSystemTime(new Date(FIXED.getTime() + 2 * MIN));
    const res = await postAnswer(ctx, u.token, s.id, { index: sp.index, answer: {} });
    expect(res.json()).toEqual({ correct: true, expected: "Imam psa" });
  });
});

// ---- B31-AC-3: Once per index ------------------------------------------------------------------------------------
describe("B31 once per index", () => {
  it("B31-AC-3: a second answer to an index gets the first reply and adds no row and no memory update", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await create(c, u.token);
    const e = s.exercises.find((x) => x.type === "multiple_choice" || x.type === "listen_choose")!;
    const right = { choice: e.payload.answer };
    const wrong = { choice: (e.payload.choices as string[]).find((x) => x !== e.payload.answer)! };
    const one = await postAnswer(c, u.token, s.id, { index: e.index, answer: right });
    expect(one.statusCode).toBe(200);
    expect(one.json()).toEqual({ correct: true, expected: e.payload.answer });
    const memoryAfterFirst = await memoryOf(c, u.userId);
    const two = await postAnswer(c, u.token, s.id, { index: e.index, answer: wrong });
    expect(two.statusCode).toBe(200);
    expect(two.json()).toEqual(one.json());
    const three = await postAnswer(c, u.token, s.id, { index: e.index, answer: right });
    expect(three.json()).toEqual(one.json());
    const rows = await resultRows(c, s.id);
    expect(rows.size).toBe(1);
    expect(rows.get(e.id)).toMatchObject({ correct: true, answer: right });
    expect(await memoryOf(c, u.userId)).toEqual(memoryAfterFirst);
    // and the other way round: a wrong first answer is kept against a later right one
    const f = s.exercises.find((x) => x.index !== e.index && (x.type === "multiple_choice" || x.type === "listen_choose"))!;
    const w1 = await postAnswer(c, u.token, s.id, { index: f.index, answer: { choice: (f.payload.choices as string[]).find((x) => x !== f.payload.answer)! } });
    const w2 = await postAnswer(c, u.token, s.id, { index: f.index, answer: { choice: f.payload.answer } });
    expect(w1.json()).toEqual({ correct: false, expected: f.payload.answer });
    expect(w2.json()).toEqual(w1.json());
    expect((await resultRows(c, s.id)).get(f.id)!.correct).toBe(false);
  });

  it("B31-AC-3: two answers to one index sent at once store one row and both get its reply", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await create(c, u.token);
    const e = s.exercises.find((x) => x.type === "multiple_choice" || x.type === "listen_choose")!;
    const right = { choice: e.payload.answer };
    const wrong = { choice: (e.payload.choices as string[]).find((x) => x !== e.payload.answer)! };
    const [a, b] = await Promise.all([
      postAnswer(c, u.token, s.id, { index: e.index, answer: right }),
      postAnswer(c, u.token, s.id, { index: e.index, answer: wrong }),
    ]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    const rows = await resultRows(c, s.id);
    expect(rows.size).toBe(1);
    const row = rows.get(e.id)!;
    expect((a.json() as Reply).correct).toBe(row.correct);
    expect(row.answer).toEqual(row.correct ? right : wrong);
    const memory = await memoryOf(c, u.userId);
    for (const id of e.itemIds) expect(memory.get(id)!.recent).toBe(row.correct ? "1" : "0");
  });

  it("B31-AC-3: an out-of-range index, a negative one, {tiles: []} and a choice for a word bank are 400, and nothing is stored", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    const of = (t: string) => s.exercises.find((e) => e.type === t)!;
    const bank = of("word_bank");
    const mc = of("multiple_choice");
    const match = of("match_pairs");
    const speak = of("speak");
    const n = s.exercises.length;
    const bad: [string, unknown][] = [
      ["index = length", { index: n, answer: { choice: "x" } }],
      ["index far out of range", { index: 999, answer: { choice: "x" } }],
      ["negative index", { index: -1, answer: { choice: "x" } }],
      ["fractional index", { index: 1.5, answer: { choice: "x" } }],
      ["string index", { index: "0", answer: { choice: "x" } }],
      ["no index", { answer: { choice: "x" } }],
      ["no answer", { index: mc.index }],
      ["empty tiles", { index: bank.index, answer: { tiles: [] } }],
      ["a choice for a word bank", { index: bank.index, answer: { choice: "x" } }],
      ["empty attempts", { index: match.index, answer: { attempts: [] } }],
      ["tiles for a match", { index: match.index, answer: { tiles: ["a"] } }],
      ["tiles for a multiple choice", { index: mc.index, answer: { tiles: ["a"] } }],
      ["{} for a multiple choice", { index: mc.index, answer: {} }],
      ["a numeric choice", { index: mc.index, answer: { choice: 5 } }],
      ["a choice for a speak", { index: speak.index, answer: { choice: "x" } }],
      ["tiles that are not strings", { index: bank.index, answer: { tiles: [1, 2] } }],
      ["an attempt without en", { index: match.index, answer: { attempts: [{ bs: "x" }] } }],
    ];
    for (const [why, body] of bad) {
      const res = await postAnswer(c, u.token, s.id, body);
      expect(res.statusCode, why).toBe(400);
    }
    expect((await resultRows(c, s.id)).size).toBe(0);
    expect((await memoryOf(c, u.userId)).size).toBe(0);
    // the last valid index is accepted
    const lastIndex = n - 1;
    const last = s.exercises[lastIndex]!;
    expect((await postAnswer(c, u.token, s.id, { index: lastIndex, answer: await answerFor(c, u.userId, last, true) })).statusCode).toBe(200);
    expect((await postAnswer(c, u.token, s.id, { index: 0, answer: await answerFor(c, u.userId, s.exercises[0]!, true) })).statusCode).toBe(200);
  });

  it("B31-AC-3: the checks run in order: no token 401, another learner's or unknown session 404 even when malformed, malformed 400, a completed session 409", async () => {
    const c = await boot();
    const u = await learner(c);
    const stranger = await learner(c);
    const s = await create(c, u.token);
    const e0 = s.exercises[0]!;
    const valid = { index: 0, answer: await answerFor(c, u.userId, e0, true) };
    const malformed = { index: 999, answer: { tiles: [] } };
    // 401 comes first: a valid answer, a malformed one, another learner's session, an unknown session, a bad token
    expect((await postAnswer(c, undefined, s.id, valid)).statusCode).toBe(401);
    expect((await postAnswer(c, undefined, s.id, malformed)).statusCode).toBe(401);
    expect((await postAnswer(c, undefined, "b31-no-such-session", malformed)).statusCode).toBe(401);
    expect((await postAnswer(c, "not-a-token", s.id, valid)).statusCode).toBe(401);
    // 404 before 400
    expect((await postAnswer(c, stranger.token, s.id, malformed)).statusCode).toBe(404);
    expect((await postAnswer(c, stranger.token, s.id, valid)).statusCode).toBe(404);
    expect((await postAnswer(c, u.token, "b31-no-such-session", malformed)).statusCode).toBe(404);
    expect((await postAnswer(c, u.token, "b31-no-such-session", valid)).statusCode).toBe(404);
    // 400 on the open session; nothing stored by any of the above
    expect((await postAnswer(c, u.token, s.id, malformed)).statusCode).toBe(400);
    expect((await resultRows(c, s.id)).size).toBe(0);
    expect((await postAnswer(c, u.token, s.id, valid)).statusCode).toBe(200);
    expect((await postComplete(c, u.token, s.id)).statusCode).toBe(200);
    // a completed session: malformed 400 (before 409), a valid answer of an open index 409, no token 401, stranger 404
    expect((await postAnswer(c, u.token, s.id, malformed)).statusCode).toBe(400);
    const e1 = s.exercises[1]!;
    const late = { index: 1, answer: await answerFor(c, u.userId, e1, true) };
    const res = await postAnswer(c, u.token, s.id, late);
    expect(res.statusCode).toBe(409);
    expect((await postAnswer(c, undefined, s.id, late)).statusCode).toBe(401);
    expect((await postAnswer(c, stranger.token, s.id, late)).statusCode).toBe(404);
    expect((await resultRows(c, s.id)).size).toBe(1);
  });
});

// ---- B31-AC-3: Recorded ------------------------------------------------------------------------------------------
describe("B31 recorded", () => {
  it("B31-AC-3: each first answer stores a row with the session id, the exercise id <id>:<index>, the item ids, the raw answer and its verdict; item_correct only for match pairs", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    const bodies = new Map<number, Answer>();
    const verdicts = new Map<number, boolean>();
    for (const e of s.exercises) {
      const right = e.index % 2 === 0;
      const answer = await answerFor(c, u.userId, e, right);
      bodies.set(e.index, answer);
      verdicts.set(e.index, right);
      expect((await postAnswer(c, u.token, s.id, { index: e.index, answer })).statusCode).toBe(200);
    }
    const rows = await resultRows(c, s.id);
    expect(rows.size).toBe(s.exercises.length);
    for (const e of s.exercises) {
      const row = rows.get(`${s.id}:${e.index}`)!;
      expect(row, e.id).toBeDefined();
      expect(row.userId).toBe(u.userId);
      expect(row.sessionId).toBe(s.id);
      expect(row.itemIds).toEqual(e.itemIds);
      expect(row.answer).toEqual(bodies.get(e.index));
      expect(row.correct).toBe(verdicts.get(e.index));
      if (e.type === "match_pairs") {
        expect(row.itemCorrect).toHaveLength(e.itemIds.length);
      } else {
        expect(row.itemCorrect).toBeNull();
      }
      expect(new Date(row.answeredAt).toISOString()).toBe(FIXED.toISOString());
    }
    const got = (await read(c, u.token, s.id)).json() as { session: Session };
    expect(got.session.answers).toEqual(s.exercises.map((e) => ({ index: e.index, correct: verdicts.get(e.index)! })));
  });

  it("B31-AC-3: memory rows change per answered item with the answer's result, with the one now, and use the app's scheme", async () => {
    const c = await boot({ env: { LEITNER_INTERVALS_DAYS: "0,2,4,8,16" } });
    const u = await learner(c);
    const s = await create(c, u.token);
    expect((await memoryOf(c, u.userId)).size).toBe(0);
    const e = s.exercises.find((x) => x.type === "multiple_choice" || x.type === "listen_choose")!;
    const f = s.exercises.find((x) => x.index !== e.index && x.itemIds.every((i) => !e.itemIds.includes(i)) && (x.type === "multiple_choice" || x.type === "listen_choose"))!;
    expect(f).toBeDefined();
    await postAnswer(c, u.token, s.id, { index: e.index, answer: await answerFor(c, u.userId, e, true) });
    await postAnswer(c, u.token, s.id, { index: f.index, answer: await answerFor(c, u.userId, f, false) });
    const memory = await memoryOf(c, u.userId);
    expect([...memory.keys()].sort()).toEqual([...new Set([...e.itemIds, ...f.itemIds])].sort());
    for (const id of e.itemIds) {
      expect(memory.get(id), `right ${id}`).toEqual({
        strength: 2,
        recent: "1",
        lastSeen: FIXED.toISOString(),
        nextDue: new Date(FIXED.getTime() + 2 * DAY).toISOString(),
      });
    }
    for (const id of f.itemIds) {
      expect(memory.get(id), `wrong ${id}`).toEqual({
        strength: 1,
        recent: "0",
        lastSeen: FIXED.toISOString(),
        nextDue: new Date(FIXED.getTime()).toISOString(),
      });
    }
  });

  it("B31-AC-3: a speak answer is stored with the raw answer {} and a word bank with its tiles", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    const sp = s.exercises.find((e) => e.type === "speak")!;
    const bank = s.exercises.find((e) => e.type === "word_bank")!;
    const tiles = String(bank.payload.answer).split(" ");
    await postAnswer(c, u.token, s.id, { index: sp.index, answer: {} });
    await postAnswer(c, u.token, s.id, { index: bank.index, answer: { tiles } });
    const rows = await resultRows(c, s.id);
    expect(rows.get(sp.id)).toMatchObject({ answer: {}, correct: false, itemCorrect: null });
    expect(rows.get(bank.id)).toMatchObject({ answer: { tiles }, correct: true, itemCorrect: null, itemIds: bank.itemIds });
  });
});

// ---- B31-AC-1 (reviewer's advisory): a session for a learner with memory ------------------------------------------
describe("B31 create with memory", () => {
  it("B31-AC-1: after recorded answers a new session's exercises equal assembleSession with that learner's memory, the stored seed and the fixed time", async () => {
    const c = await boot();
    const u = await learner(c);
    const s0 = await create(c, u.token);
    await answerAll(c, u, s0, first(3));
    const s1 = await create(c, u.token);
    const rows = (await c.handle.db.select().from(poolItems)) as unknown as PoolItem[];
    const pool = new Map<string, PoolItem[]>();
    for (const r of rows) if (r.skillId !== null) pool.set(r.skillId, [...(pool.get(r.skillId) ?? []), r]);
    const skillRows = rowsOf(
      await c.handle.db.execute(sql`select s.id as id from skills s join units u on u.id = s.unit_id order by u.order_index, s.order_index`),
    );
    const memory = await loadMemory(c.handle.db, u.userId, pool.get(S1)!.map((i) => i.id));
    expect(memory.size).toBeGreaterThan(0);
    const input = {
      skillId: S1,
      pool,
      skillOrder: skillRows.map((r) => String(r.id)),
      instructions: rows.filter((r) => r.kind === "instruction"),
      reviewCandidates: [],
      settings: c.settings,
      now: new Date(FIXED),
      seed: await storedSeed(c, s1.id),
    };
    const withMemory = assembleSession({ ...input, memory });
    const withoutMemory = assembleSession({ ...input, memory: new Map() });
    expect(s1.exercises).toEqual(exercisesOf(s1.id, withMemory));
    // the learner's memory shaped the plan: an empty memory would have given another one
    expect(JSON.stringify(exercisesOf(s1.id, withoutMemory))).not.toBe(JSON.stringify(exercisesOf(s1.id, withMemory)));
  });
});

// ---- B31-AC-4: Complete ------------------------------------------------------------------------------------------
describe("B31 complete", () => {
  it("B31-AC-4: eight right and four wrong of twelve: xp +80, hearts -4, the streak counted, passed, correct 8, wrong 4, total 12", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    expect(s.exercises).toHaveLength(12);
    await answerAll(c, u, s, first(8));
    const before = await statsOf(c, u.userId);
    expect(before).toMatchObject({ xp: 0, hearts: 5 });
    const res = await postComplete(c, u.token, s.id);
    expect(res.statusCode).toBe(200);
    const body = res.json() as CompleteReply;
    expect(body).toMatchObject({ passed: true, correct: 8, wrong: 4, total: 12, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect(body.stats).toMatchObject({ xp: 80, hearts: 1, streak: 1 });
    expect(Object.keys(body).sort()).toEqual(["correct", "crownLevel", "passed", "progress", "skillComplete", "stats", "total", "unlockedSkillIds", "wrong"]);
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 80, hearts: 1, streak: 1, lastActive: FIXED.toISOString() });
    const stored = rowsOf(await c.handle.db.execute(sql`select result, completed_at from learning_sessions where id = ${s.id}`))[0]!;
    expect(jsonOf(stored.result)).toEqual(body);
    expect(new Date(stored.completed_at as string | Date).toISOString()).toBe(FIXED.toISOString());
    expect(((await read(c, u.token, s.id)).json() as { session: Session }).session.completedAt).toBe(FIXED.toISOString());
  });

  it("B31-AC-4: hearts regenerate first and then lose one per wrong answer; the streak of yesterday goes up by one; xp adds to the old xp", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    await answerAll(c, u, s, first(8));
    const heartsAt = new Date(FIXED.getTime() - 65 * MIN).toISOString();
    const yesterday = new Date(FIXED.getTime() - DAY).toISOString();
    await c.handle.db.execute(
      sql`update user_stats set xp = 100, hearts = 3, streak = 3, hearts_updated_at = ${heartsAt}::timestamptz, last_active = ${yesterday}::timestamptz where user_id = ${u.userId}`,
    );
    const res = await postComplete(c, u.token, s.id);
    expect(res.statusCode).toBe(200);
    // 3 hearts + 2 regenerated (65 min / 30) = 5, minus 4 wrong = 1 (the other order would give 2, none 0)
    expect((res.json() as CompleteReply).stats).toMatchObject({ xp: 180, hearts: 1, streak: 4 });
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 180, hearts: 1, streak: 4, lastActive: FIXED.toISOString() });
  });

  it("B31-AC-4: the streak resets to 1 after a gap and stays on the same day", async () => {
    const c = await boot();
    const u = await learner(c);
    const v = await learner(c);
    for (const [who, last, streak, want] of [
      [u, new Date(FIXED.getTime() - 3 * DAY), 7, 1],
      [v, new Date(FIXED.getTime() - 2 * MIN), 7, 7],
    ] as const) {
      const s = await create(c, who.token);
      await answerAll(c, who, { ...s, exercises: s.exercises.slice(0, 1) }, () => true);
      await c.handle.db.execute(sql`update user_stats set streak = ${streak}, last_active = ${last.toISOString()}::timestamptz where user_id = ${who.userId}`);
      const res = await postComplete(c, who.token, s.id);
      expect((res.json() as CompleteReply).stats.streak).toBe(want);
      expect((await statsOf(c, who.userId)).streak).toBe(want);
    }
  });

  it("B31-AC-4: passed is 60 % of the plan's total or more: 3 of 5 passes, 2 of 5 fails (and still costs the hearts), 7 of 12 right with none wrong fails", async () => {
    const c = await boot({ env: { SESSION_LENGTH: "5" } });
    const u = await learner(c);
    const s = await create(c, u.token);
    expect(s.exercises).toHaveLength(5);
    await answerAll(c, u, { ...s, exercises: s.exercises.slice(0, 3) }, () => true);
    const pass = (await postComplete(c, u.token, s.id)).json() as CompleteReply;
    expect(pass).toMatchObject({ passed: true, correct: 3, wrong: 0, total: 5 });
    const v = await learner(c);
    const t = await create(c, v.token);
    await answerAll(c, v, t, first(2));
    const fail = (await postComplete(c, v.token, t.id)).json() as CompleteReply;
    expect(fail).toMatchObject({ passed: false, correct: 2, wrong: 3, total: 5, crownLevel: 0, skillComplete: false });
    expect(fail.stats).toMatchObject({ xp: 20, hearts: 2 });
    await c.app.close();
    await c.handle.close();
    const d = await boot();
    const w = await learner(d);
    const x = await create(d, w.token);
    expect(x.exercises).toHaveLength(12);
    await answerAll(d, w, { ...x, exercises: x.exercises.slice(0, 7) }, () => true);
    expect(((await postComplete(d, w.token, x.id)).json() as CompleteReply)).toMatchObject({ passed: false, correct: 7, wrong: 0, total: 12 });
  });

  it("B31-AC-4: a second complete replays the same reply with 200 and changes no stat, even later; the stored row is untouched", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    await answerAll(c, u, s, first(8));
    const one = await postComplete(c, u.token, s.id);
    expect(one.statusCode).toBe(200);
    const stats = await statsOf(c, u.userId);
    const rowBefore = rowsOf(await c.handle.db.execute(sql`select result, completed_at from learning_sessions where id = ${s.id}`))[0]!;
    vi.setSystemTime(new Date(FIXED.getTime() + 10 * MIN));
    const two = await postComplete(c, u.token, s.id);
    const three = await postComplete(c, u.token, s.id);
    expect(two.statusCode).toBe(200);
    expect(three.statusCode).toBe(200);
    expect(two.json()).toEqual(one.json());
    expect(three.json()).toEqual(one.json());
    expect(await statsOf(c, u.userId)).toEqual(stats);
    const rowAfter = rowsOf(await c.handle.db.execute(sql`select result, completed_at from learning_sessions where id = ${s.id}`))[0]!;
    expect(new Date(rowAfter.completed_at as string | Date).toISOString()).toBe(new Date(rowBefore.completed_at as string | Date).toISOString());
    expect(jsonOf(rowAfter.result)).toEqual(jsonOf(rowBefore.result));
  });

  it("B31-AC-4: two completes sent at once apply the stats once and both answer 200 with the same reply", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await createWithAllTypes(c, u.token);
    await answerAll(c, u, s, first(8));
    const [a, b] = await Promise.all([postComplete(c, u.token, s.id), postComplete(c, u.token, s.id)]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(a.json()).toEqual(b.json());
    expect((a.json() as CompleteReply)).toMatchObject({ correct: 8, wrong: 4, total: 12, passed: true });
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 80, hearts: 1, streak: 1 });
  });

  it("B31-AC-4: answering after complete is 409 and records nothing; a complete with no answer is 409 'No answers yet' and the session stays open", async () => {
    const c = await boot();
    const u = await learner(c);
    const s = await create(c, u.token);
    const empty = await postComplete(c, u.token, s.id);
    expect(empty.statusCode).toBe(409);
    expect((empty.json() as { error: string }).error).toBe("No answers yet");
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 0, hearts: 5, streak: 0, lastActive: null });
    expect(((await read(c, u.token, s.id)).json() as { session: Session }).session.completedAt).toBeNull();
    expect((await postAnswer(c, u.token, s.id, { index: 0, answer: await answerFor(c, u.userId, s.exercises[0]!, true) })).statusCode).toBe(200);
    expect((await postComplete(c, u.token, s.id)).statusCode).toBe(200);
    const late = await postAnswer(c, u.token, s.id, { index: 1, answer: await answerFor(c, u.userId, s.exercises[1]!, true) });
    expect(late.statusCode).toBe(409);
    expect((await resultRows(c, s.id)).size).toBe(1);
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 10 });
  });

  it("B31-AC-4: complete needs a token (401) and is 404 for another learner's or an unknown session, applying nothing", async () => {
    const c = await boot();
    const u = await learner(c);
    const stranger = await learner(c);
    const s = await create(c, u.token);
    await answerAll(c, u, { ...s, exercises: s.exercises.slice(0, 2) }, () => true);
    expect((await postComplete(c, undefined, s.id)).statusCode).toBe(401);
    expect((await postComplete(c, stranger.token, s.id)).statusCode).toBe(404);
    expect((await postComplete(c, u.token, "b31-no-such-session")).statusCode).toBe(404);
    expect(await statsOf(c, u.userId)).toMatchObject({ xp: 0, hearts: 5 });
    expect(((await read(c, u.token, s.id)).json() as { session: Session }).session.completedAt).toBeNull();
    expect((await postComplete(c, u.token, s.id)).statusCode).toBe(200);
  });
});

// ---- B31-AC-5: Skill completion ----------------------------------------------------------------------------------
describe("B31 skill completion", () => {
  const ENV = { SKILL_COMPLETE_SESSIONS: "2" };

  /** Presses sessions until one plan holds a match pairs, so a word can be right in its item_correct only. */
  async function matchSession(c: Ctx, token: string): Promise<Session> {
    for (let i = 0; i < 40; i++) {
      const s = await create(c, token);
      if (s.exercises.some((e) => e.type === "match_pairs")) return s;
    }
    throw new Error("no session with a match pairs");
  }

  /** Answers a session: every exercise right, except where `mode` says otherwise for the word `w`. */
  async function play(c: Ctx, u: Learner, s: Session, mode: "all" | "wordNeverRight" | "wordOnlyInMatch" | "fail", w?: string) {
    const { bsOf } = await wordIds(c);
    for (const e of s.exercises) {
      let answer: Answer;
      let ok: boolean;
      if (mode === "fail") {
        ok = e.index < 4;
        answer = await answerFor(c, u.userId, e, ok);
      } else if (mode === "all" || w === undefined) {
        ok = true;
        answer = await answerFor(c, u.userId, e, true);
      } else if (e.type === "match_pairs") {
        const bs = bsOf.get(w)!;
        answer = { attempts: attemptsOf(e, mode === "wordNeverRight" ? "wrongFirst" : "retryWrong", bs) };
        ok = false;
      } else if (e.itemIds.includes(w)) {
        ok = false;
        answer = await answerFor(c, u.userId, e, false);
      } else {
        ok = true;
        answer = await answerFor(c, u.userId, e, true);
      }
      const res = await postAnswer(c, u.token, s.id, { index: e.index, answer });
      expect(res.statusCode).toBe(200);
      expect((res.json() as Reply).correct, `${e.type} #${e.index}`).toBe(ok);
    }
    const done = await postComplete(c, u.token, s.id);
    expect(done.statusCode).toBe(200);
    return done.json() as CompleteReply;
  }

  async function rightFixed(c: Ctx, userId: string, except?: string) {
    for (const id of (await wordIds(c)).ids) if (id !== except) await insertFixed(c, userId, [id], true);
  }

  it("B31-AC-5: one passed session leaves the crown at 0; a second passed one crowns the skill 1 and unlocks the next; a third raises it to 2", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    await rightFixed(c, u.userId);
    const one = await play(c, u, await create(c, u.token), "all");
    expect(one).toMatchObject({ passed: true, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect((await crownOf(c, u.userId, S1))?.crown ?? 0).toBe(0);
    expect((await press(c.app, u.token, { skillId: S2 })).statusCode).toBe(403);
    const two = await play(c, u, await create(c, u.token), "all");
    expect(two).toMatchObject({ passed: true, skillComplete: true, crownLevel: 1, unlockedSkillIds: [S2] });
    expect(await crownOf(c, u.userId, S1)).toEqual({ crown: 1, unlocked: true });
    expect(await crownOf(c, u.userId, S2)).toEqual({ crown: 0, unlocked: true });
    expect((await press(c.app, u.token, { skillId: S2 })).statusCode).toBe(201);
    const three = await play(c, u, await create(c, u.token), "all");
    expect(three).toMatchObject({ passed: true, crownLevel: 2, unlockedSkillIds: [] });
    expect(await crownOf(c, u.userId, S1)).toEqual({ crown: 2, unlocked: true });
  });

  it("B31-AC-5: a failed session never crowns and does not count: fail, pass, fail, pass crowns only at the second pass", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    await rightFixed(c, u.userId);
    const failed1 = await play(c, u, await create(c, u.token), "fail");
    expect(failed1).toMatchObject({ passed: false, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect(await play(c, u, await create(c, u.token), "fail")).toMatchObject({ passed: false, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect(await crownOf(c, u.userId, S1)).toBeUndefined();
    expect((await press(c.app, u.token, { skillId: S2 })).statusCode).toBe(403);
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, crownLevel: 1, unlockedSkillIds: [S2] });
  });

  it("B31-AC-5: with SKILL_COMPLETE_SESSIONS=1 a first passed session crowns; a failed first session does not", async () => {
    const c = await boot({ env: { SKILL_COMPLETE_SESSIONS: "1" } });
    const u = await learner(c);
    await rightFixed(c, u.userId);
    expect(await play(c, u, await create(c, u.token), "fail")).toMatchObject({ passed: false, crownLevel: 0 });
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, crownLevel: 1, unlockedSkillIds: [S2], skillComplete: true });
  });

  it("B31-AC-5: a word never right keeps two passed sessions from crowning; the session where it is right does", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    const probe = await matchSession(c, u.token);
    const w = probe.exercises.find((e) => e.type === "match_pairs")!.itemIds[1]!;
    await rightFixed(c, u.userId, w);
    const a = await play(c, u, probe, "wordNeverRight", w);
    expect(a).toMatchObject({ passed: true, crownLevel: 0 });
    const b = await play(c, u, await matchSession(c, u.token), "wordNeverRight", w);
    expect(b).toMatchObject({ passed: true, skillComplete: false, crownLevel: 0, unlockedSkillIds: [] });
    expect(await crownOf(c, u.userId, S1)).toBeUndefined();
    expect((await press(c.app, u.token, { skillId: S2 })).statusCode).toBe(403);
    const third = await play(c, u, await create(c, u.token), "all");
    expect(third).toMatchObject({ passed: true, skillComplete: true, crownLevel: 1, unlockedSkillIds: [S2] });
  });

  it("B31-AC-5: a word right only in a match pairs' item_correct (its first attempt right, the match wrong) counts: the second passed session crowns", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    const probe = await matchSession(c, u.token);
    const w = probe.exercises.find((e) => e.type === "match_pairs")!.itemIds[1]!;
    await rightFixed(c, u.userId, w);
    expect(await play(c, u, probe, "wordNeverRight", w)).toMatchObject({ passed: true, crownLevel: 0 });
    const second = await matchSession(c, u.token);
    const res = await play(c, u, second, "wordOnlyInMatch", w);
    const rows = await resultRows(c, second.id);
    const m = second.exercises.find((e) => e.type === "match_pairs")!;
    expect(rows.get(m.id)).toMatchObject({ correct: false });
    expect(rows.get(m.id)!.itemCorrect).toEqual(m.itemIds.map(() => true));
    for (const e of second.exercises) if (e.type !== "match_pairs" && e.itemIds.includes(w)) expect(rows.get(e.id)!.correct).toBe(false);
    expect(res).toMatchObject({ passed: true, skillComplete: true, crownLevel: 1, unlockedSkillIds: [S2] });
    expect(await crownOf(c, u.userId, S1)).toEqual({ crown: 1, unlocked: true });
  });

  it("B31-AC-5: a fixed lesson's result counts for a word like a session's (a non-session row, item_correct read per word)", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    const probe = await matchSession(c, u.token);
    const w = probe.exercises.find((e) => e.type === "match_pairs")!.itemIds[1]!;
    const { ids } = await wordIds(c);
    for (const id of ids) if (id !== w) await insertFixed(c, u.userId, [id], true);
    // the word's only fixed-lesson result: a row wrong as a whole whose item_correct says this word was right
    await insertFixed(c, u.userId, [ids.find((i) => i !== w)!, w], false, [false, true]);
    expect(await play(c, u, probe, "wordNeverRight", w)).toMatchObject({ passed: true, crownLevel: 0 });
    expect(await play(c, u, await matchSession(c, u.token), "wordNeverRight", w)).toMatchObject({
      passed: true,
      skillComplete: true,
      crownLevel: 1,
      unlockedSkillIds: [S2],
    });
  });

  it("B31-AC-5: every later passed session of a crowned skill raises the crown by one, up to 5; a failed one changes nothing", async () => {
    const c = await boot({ env: ENV });
    const u = await learner(c);
    await rightFixed(c, u.userId);
    await c.handle.db.insert(userSkillProgress).values({ userId: u.userId, skillId: S1, crownLevel: 1, unlocked: true });
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, crownLevel: 2 });
    expect(await play(c, u, await create(c, u.token), "fail")).toMatchObject({ passed: false, crownLevel: 2 });
    expect((await crownOf(c, u.userId, S1))!.crown).toBe(2);
    await c.handle.db.execute(sql`update user_skill_progress set crown_level = 4 where user_id = ${u.userId} and skill_id = ${S1}`);
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, crownLevel: 5 });
    expect(await play(c, u, await create(c, u.token), "all")).toMatchObject({ passed: true, crownLevel: 5 });
    expect((await crownOf(c, u.userId, S1))!.crown).toBe(5);
  });
});
