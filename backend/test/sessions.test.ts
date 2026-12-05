import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp, type BuildAppOptions } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { poolItems, userSkillProgress } from "../src/db/schema.js";
import { loadLearningSettings, type LearningSettings } from "../src/learning-settings.js";
import { assembleSession } from "../src/services/assembler.js";
import { KINDS, type PoolItem } from "../src/services/exercise-templates.js";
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
