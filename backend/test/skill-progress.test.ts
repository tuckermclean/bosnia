import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp, type BuildAppOptions } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { loadLearningSettings, type LearningSettings } from "../src/learning-settings.js";
import { seedCourse, type AudioManifest, type RawCourse } from "../scripts/seed-course.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

// B33: a skill's progress toward completion. The count lives in `backend/src/services/skill-progress.ts`, whose
// interface this file fixes (the spec leaves the names to the tester):
//
//   export type SkillProgress = { wordsLearned: number; wordsTotal: number; sessionsPassed: number; sessionsRequired: number };
//   export function skillProgress(db: Db, userId: string, skillId: string, settings: LearningSettings): Promise<SkillProgress>;
//   export function isSkillComplete(progress: SkillProgress): boolean;   // sessionsPassed >= sessionsRequired && wordsLearned === wordsTotal
//
// `skillProgress` takes the database (or a transaction), reads `settings.completeSessions` for `sessionsRequired`,
// and counts the learner's `answer_results` and `learning_sessions` rows as stored. The module does not exist on
// main: it is imported inside the cases (by a path held in a variable), so each case fails on its own line instead
// of the file failing to load. The routes' replies are tested through the routes; the count's numbers through the
// module and, in the other cases, through the routes' own `progress` / `sessionProgress`.

const FIXED = new Date("2026-03-10T12:00:00.000Z");
const AUDIO_BASE = "https://audio.example.test/audio";
const VOICE = "bs-BA-GoranNeural";

type Progress = { wordsLearned: number; wordsTotal: number; sessionsPassed: number; sessionsRequired: number };
type Mod = {
  skillProgress(db: unknown, userId: string, skillId: string, settings: LearningSettings): Promise<Progress>;
  isSkillComplete(progress: Progress): boolean;
};
async function loadModule(): Promise<Mod> {
  const path = new URL("../src/services/skill-progress.ts", import.meta.url).href;
  return (await import(/* @vite-ignore */ path)) as Mod;
}

// ---- the in-test course (as B31's): s1 (four words, one sentence), s2 (four words), s3 (two words), s4 (empty) ----
const S1 = "b33-s1";
const S2 = "b33-s2";
const S3 = "b33-s3";
const S4 = "b33-s4-empty";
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

function course(): { course: RawCourse; manifest: AudioManifest } {
  const manifest: AudioManifest = {};
  const sentence = { bs: "Imam psa.", en: "I have a dog.", words: [] as string[] };
  manifest["h-sentence"] = { url: "sentence.mp3", text: sentence.bs, voice: VOICE };
  const skill = (id: string, order: number) => {
    const vocab = WORDS[id]!;
    for (const w of vocab) manifest[`h-${w.bs}`] = { url: `${w.bs}.mp3`, text: w.bs, voice: VOICE };
    return {
      id,
      order,
      title: id,
      titleEn: id,
      grammarTip: "tip",
      reviewStatus: "reviewed" as const,
      lessons: [{ id: `${id}-l1`, order: 1, title: "Lesson", exercises: [] }],
      vocab,
      sentences: id === S1 ? [sentence] : [],
    };
  };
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
    units: [unit("b33-u1", 1, [skill(S1, 1), skill(S2, 2)]), unit("b33-u2", 2, [skill(S3, 1), skill(S4, 2)])],
    instructions: {
      reviewStatus: "reviewed",
      items: Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, { bs: `bs ${k}`, en: `en ${k}` }])),
    },
  };
  return { course: raw, manifest };
}

// ---- the app, the learners, the readers ------------------------------------------------------------------------
const rowsOf = (res: unknown) => (res as { rows: Record<string, unknown>[] }).rows;
const settingsOf = (env: Record<string, string> = {}): LearningSettings =>
  loadLearningSettings({ SESSION_NEW_ITEMS: "6", ...env });

interface Ctx {
  handle: DbHandle;
  app: FastifyInstance;
  settings: LearningSettings;
}
const open: Ctx[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED);
});

afterEach(async () => {
  vi.useRealTimers();
  for (const c of open.splice(0)) {
    await c.app.close();
    await c.handle.close();
  }
});

async function boot(env: Record<string, string> = {}): Promise<Ctx> {
  const handle = await createTestDb();
  const settings = settingsOf(env);
  const options = { logger: false, learningSettings: settings };
  const app = buildApp({ db: handle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() }, options as BuildAppOptions);
  const c: Ctx = { handle, app, settings };
  open.push(c);
  await app.ready();
  const { course: raw, manifest } = course();
  await seedCourse(handle.db, raw, manifest, { audioBaseUrl: AUDIO_BASE });
  return c;
}

type Learner = { userId: string; token: string };
let userCount = 0;
async function signUp(c: Ctx): Promise<Learner> {
  const res = await c.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `b33-learner-${++userCount}@example.com`, password: "password1" },
  });
  const body = res.json() as { user: { id: string }; accessToken: string };
  return { userId: body.user.id, token: body.accessToken };
}
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

type Exercise = { id: string; index: number; type: string; payload: Record<string, any>; itemIds: string[] };
type Session = { id: string; kind: string; skillId: string | null; exercises: Exercise[] };
type Pair = { bs: string; en: string };

async function create(c: Ctx, u: Learner, payload: Record<string, unknown> = { skillId: S1 }): Promise<Session> {
  const res = await c.app.inject({ method: "POST", url: "/api/sessions", headers: auth(u.token), payload });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { session: Session }).session;
}

async function complete(c: Ctx, u: Learner, sessionId: string) {
  return c.app.inject({ method: "POST", url: `/api/sessions/${sessionId}/complete`, headers: auth(u.token) });
}

type CompleteReply = {
  passed: boolean;
  skillComplete: boolean;
  crownLevel: number | null;
  unlockedSkillIds: string[];
  progress?: Progress | null;
} & Record<string, unknown>;

async function completeOk(c: Ctx, u: Learner, sessionId: string): Promise<CompleteReply> {
  const res = await complete(c, u, sessionId);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as CompleteReply;
}

async function wordsOf(c: Ctx, skillId: string) {
  const rows = rowsOf(
    await c.handle.db.execute(sql`select id, bs from pool_items where skill_id = ${skillId} and kind = 'word' order by order_index`),
  );
  return { ids: rows.map((r) => String(r.id)), bs: new Map(rows.map((r) => [String(r.id), String(r.bs)])) };
}

async function sentenceOf(c: Ctx, skillId: string): Promise<string> {
  return String(rowsOf(await c.handle.db.execute(sql`select id from pool_items where skill_id = ${skillId} and kind = 'sentence'`))[0]!.id);
}

/** A recorded result as B26 writes it; `sessionId` null is a fixed lesson's. */
let rowSeq = 0;
async function record(
  c: Ctx,
  userId: string,
  sessionId: string | null,
  itemIds: string[],
  correct: boolean,
  itemCorrect: boolean[] | null = null,
) {
  const n = ++rowSeq;
  await c.handle.db.execute(sql`
    insert into answer_results (id, user_id, exercise_id, session_id, item_ids, item_correct, correct, answer)
    values (${`b33-ar-${n}`}, ${userId}, ${`${sessionId ?? "b33-fixed"}:${n}`}, ${sessionId}, ${JSON.stringify(itemIds)}::jsonb,
      ${itemCorrect === null ? null : JSON.stringify(itemCorrect)}::jsonb, ${correct}, null)`);
}

/** A session row's stored outcome, as complete would leave it. */
async function finish(c: Ctx, sessionId: string, result: unknown) {
  await c.handle.db.execute(
    sql`update learning_sessions set result = ${JSON.stringify(result)}::jsonb, completed_at = now() where id = ${sessionId}`,
  );
}

async function setCrown(c: Ctx, userId: string, skillId: string, crown: number) {
  await c.handle.db.execute(sql`
    insert into user_skill_progress (user_id, skill_id, crown_level, unlocked) values (${userId}, ${skillId}, ${crown}, true)
    on conflict (user_id, skill_id) do update set crown_level = ${crown}, unlocked = true`);
}

async function crownOf(c: Ctx, userId: string, skillId: string): Promise<number | undefined> {
  const r = rowsOf(
    await c.handle.db.execute(sql`select crown_level from user_skill_progress where user_id = ${userId} and skill_id = ${skillId}`),
  )[0];
  return r ? Number(r.crown_level) : undefined;
}

/** The words of `skillId` with a correct recorded result of `userId`, read with raw SQL (the oracle of the route cases). */
async function learnedOracle(c: Ctx, userId: string, skillId: string): Promise<number> {
  const { ids } = await wordsOf(c, skillId);
  const rows = rowsOf(await c.handle.db.execute(sql`select item_ids, item_correct, correct from answer_results where user_id = ${userId}`));
  const right = new Set<string>();
  for (const r of rows) {
    const itemIds = r.item_ids as string[];
    const ic = r.item_correct as boolean[] | null;
    itemIds.forEach((id, i) => {
      if (ic?.[i] ?? (r.correct as boolean)) right.add(id);
    });
  }
  return ids.filter((id) => right.has(id)).length;
}

// ---- answers built from a plan (as B31's tests) ----------------------------------------------------------------
const MIN = 60_000;
async function addAttempt(c: Ctx, userId: string, exerciseId: string, phrase: string) {
  await c.handle.db.execute(sql`
    insert into pronunciation_attempts (id, user_id, exercise_id, target_phrase, transcript, score, per_word, created_at)
    values (${`b33-pa-${++rowSeq}`}, ${userId}, ${exerciseId}, ${phrase}, ${phrase}, 85, '[]'::jsonb, ${new Date(Date.now() - MIN).toISOString()})`);
}

/** An answer for `e`: right, or wrong; a wrong match gets a wrong first attempt on `avoidBs` (default: its first pair). */
async function answerFor(c: Ctx, u: Learner, e: Exercise, right: boolean, avoidBs?: string): Promise<Record<string, unknown>> {
  const p = e.payload;
  switch (e.type) {
    case "multiple_choice":
    case "listen_choose":
      return { choice: right ? p.answer : (p.choices as string[]).find((x) => x !== p.answer)! };
    case "word_bank":
      return { tiles: right ? String(p.answer).split(" ") : [...String(p.answer).split(" "), "extra"] };
    case "match_pairs": {
      const pairs = (p.pairs as Pair[]).map((x) => ({ bs: x.bs, en: x.en }));
      if (right) return { attempts: pairs };
      const target = pairs.find((x) => x.bs === avoidBs) ?? pairs[0]!;
      const other = pairs.find((x) => x.bs !== target.bs)!;
      return { attempts: [{ bs: target.bs, en: other.en }, ...pairs] };
    }
    default:
      if (right) await addAttempt(c, u.userId, e.id, p.targetPhrase);
      return {};
  }
}

async function answerOne(c: Ctx, u: Learner, s: Session, e: Exercise, right: boolean, avoidBs?: string) {
  const res = await c.app.inject({
    method: "POST",
    url: `/api/sessions/${s.id}/answers`,
    headers: auth(u.token),
    payload: { index: e.index, answer: await answerFor(c, u, e, right, avoidBs) },
  });
  expect(res.statusCode, `${e.type} #${e.index}: ${res.body}`).toBe(200);
}

/** Answers every exercise of `s`; `right(e)` says which are right; none of `avoid` (a word id and its bs) is ever answered right. */
async function answerAll(
  c: Ctx,
  u: Learner,
  s: Session,
  right: (e: Exercise) => boolean,
  avoid?: { id: string; bs: string },
) {
  for (const e of s.exercises) {
    const forcedWrong = avoid !== undefined && e.itemIds.includes(avoid.id);
    await answerOne(c, u, s, e, forcedWrong ? false : right(e), avoid?.bs);
  }
}

/** Presses until at most `maxForced` exercises of the plan hold the word `avoid` (so a session that avoids it can still pass). */
async function createAvoiding(c: Ctx, u: Learner, avoid: string): Promise<Session> {
  for (let i = 0; i < 60; i++) {
    const s = await create(c, u);
    const forced = s.exercises.filter((e) => e.itemIds.includes(avoid)).length;
    if (forced <= s.exercises.length - Math.ceil(s.exercises.length * 0.6)) return s;
  }
  throw new Error("no session whose plan lets a learner pass while never answering the word right");
}

async function progressReply(c: Ctx, u: Learner) {
  const res = await c.app.inject({ method: "GET", url: "/api/progress", headers: auth(u.token) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as { stats: Record<string, unknown>; skillProgress: Record<string, unknown>[]; sessionProgress: unknown };
}

// ---- B33-AC-1: the count ---------------------------------------------------------------------------------------
describe("B33 the count", () => {
  it("B33-AC-1: a new learner on a skill of four words has {wordsLearned 0, wordsTotal 4, sessionsPassed 0, sessionsRequired 2}", async () => {
    const c = await boot();
    const u = await signUp(c);
    const { skillProgress } = await loadModule();
    expect(await skillProgress(c.handle.db, u.userId, S1, c.settings)).toEqual({
      wordsLearned: 0,
      wordsTotal: 4,
      sessionsPassed: 0,
      sessionsRequired: 2,
    });
    // wordsTotal is the skill's own words: two in s3, four in s2
    expect((await skillProgress(c.handle.db, u.userId, S3, c.settings)).wordsTotal).toBe(2);
    expect((await skillProgress(c.handle.db, u.userId, S2, c.settings)).wordsTotal).toBe(4);
  });

  it("B33-AC-1: wordsLearned counts a word right in a session, one right only in a match's item_correct and one right only in a fixed lesson's row (3), not a word only ever wrong, a sentence, or another skill's word or learner", async () => {
    const c = await boot();
    const u = await signUp(c);
    const v = await signUp(c);
    const { skillProgress } = await loadModule();
    const [w0, w1, w2, w3] = (await wordsOf(c, S1)).ids as [string, string, string, string];
    const sentence = await sentenceOf(c, S1);
    const s2Word = (await wordsOf(c, S2)).ids[0]!;
    const sess = await create(c, u);
    const sessV = await create(c, v);

    // w0 right in a session
    await record(c, u.userId, sess.id, [w0], true);
    expect((await skillProgress(c.handle.db, u.userId, S1, c.settings)).wordsLearned).toBe(1);
    // w1 right only in a match pairs' item_correct (the row itself is wrong)
    await record(c, u.userId, sess.id, [w0, w1, w2, w3], false, [false, true, false, false]);
    expect((await skillProgress(c.handle.db, u.userId, S1, c.settings)).wordsLearned).toBe(2);
    // w2 right only in a fixed lesson's row (no session)
    await record(c, u.userId, null, [w2], true);
    expect((await skillProgress(c.handle.db, u.userId, S1, c.settings)).wordsLearned).toBe(3);
    // w3 only ever answered wrong: a wrong row, and an item_correct false inside a right row
    await record(c, u.userId, sess.id, [w3], false);
    await record(c, u.userId, sess.id, [w3, w0], true, [false, true]);
    // a sentence answered right, another skill's word right, and another learner's answers add nothing
    await record(c, u.userId, sess.id, [sentence], true);
    await record(c, u.userId, null, [s2Word], true);
    await record(c, v.userId, sessV.id, [w3], true);
    await record(c, v.userId, null, [w3, w2], true);
    expect(await skillProgress(c.handle.db, u.userId, S1, c.settings)).toEqual({
      wordsLearned: 3,
      wordsTotal: 4,
      sessionsPassed: 0,
      sessionsRequired: 2,
    });
    // the other learner's own count has w3 and w2
    expect((await skillProgress(c.handle.db, v.userId, S1, c.settings)).wordsLearned).toBe(2);
    // the other skill counts only its own words
    expect(await skillProgress(c.handle.db, u.userId, S2, c.settings)).toMatchObject({ wordsLearned: 1, wordsTotal: 4 });
  });

  it("B33-AC-1: sessionsPassed counts the learner's passed sessions of the skill, not a failed one, an uncompleted one, another skill's or another learner's", async () => {
    const c = await boot();
    const u = await signUp(c);
    const v = await signUp(c);
    const { skillProgress } = await loadModule();
    const passed = await create(c, u);
    const failed = await create(c, u);
    await create(c, u); // never completed
    const other = await create(c, v);
    await finish(c, passed.id, { passed: true });
    await finish(c, failed.id, { passed: false });
    await finish(c, other.id, { passed: true });
    await setCrown(c, u.userId, S2, 0);
    const s2 = await create(c, u, { skillId: S2 });
    await finish(c, s2.id, { passed: true });

    expect(await skillProgress(c.handle.db, u.userId, S1, c.settings)).toMatchObject({ sessionsPassed: 1 });
    expect(await skillProgress(c.handle.db, v.userId, S1, c.settings)).toMatchObject({ sessionsPassed: 1, wordsLearned: 0 });
    expect(await skillProgress(c.handle.db, u.userId, S2, c.settings)).toMatchObject({ sessionsPassed: 1 });
    const again = await create(c, u);
    await finish(c, again.id, { passed: true });
    expect(await skillProgress(c.handle.db, u.userId, S1, c.settings)).toMatchObject({ sessionsPassed: 2 });
  });

  it("B33-AC-1: with SKILL_COMPLETE_SESSIONS=3, sessionsRequired is 3", async () => {
    const c = await boot({ SKILL_COMPLETE_SESSIONS: "3" });
    const u = await signUp(c);
    const { skillProgress } = await loadModule();
    expect(await skillProgress(c.handle.db, u.userId, S1, c.settings)).toEqual({
      wordsLearned: 0,
      wordsTotal: 4,
      sessionsPassed: 0,
      sessionsRequired: 3,
    });
  });
});

// ---- B33-AC-2: complete ----------------------------------------------------------------------------------------
describe("B33 complete", () => {
  it("B33-AC-2: a passed first session replies progress with sessionsPassed 1 (itself counted) and the words learned so far, skillComplete false; a failed one replies sessionsPassed without it; the session that meets the rule completes the skill; a second complete replays progress", async () => {
    const c = await boot();
    const u = await signUp(c);
    const words = (await wordsOf(c, S1)).ids;

    // first passed session: itself counted, rule not met (one of two)
    const s1 = await create(c, u);
    await answerAll(c, u, s1, () => true);
    const r1 = await completeOk(c, u, s1.id);
    expect(r1.passed).toBe(true);
    const learned1 = await learnedOracle(c, u.userId, S1);
    expect(learned1).toBeGreaterThanOrEqual(1);
    expect(r1.progress).toEqual({ wordsLearned: learned1, wordsTotal: 4, sessionsPassed: 1, sessionsRequired: 2 });
    expect(r1.skillComplete).toBe(false);
    expect(r1.crownLevel).toBe(0);
    expect(r1.unlockedSkillIds).toEqual([]);

    // a failed session: its answers count, itself does not
    const s2 = await create(c, u);
    await answerAll(c, u, s2, (e) => e.index < 3);
    const r2 = await completeOk(c, u, s2.id);
    expect(r2.passed).toBe(false);
    expect(r2.skillComplete).toBe(false);
    expect(r2.progress).toEqual({
      wordsLearned: await learnedOracle(c, u.userId, S1),
      wordsTotal: 4,
      sessionsPassed: 1,
      sessionsRequired: 2,
    });

    // every word right once in fixed lessons, then the session that meets the rule
    for (const w of words) await record(c, u.userId, null, [w], true);
    const s3 = await create(c, u);
    await answerAll(c, u, s3, () => true);
    const r3 = await completeOk(c, u, s3.id);
    expect(r3.passed).toBe(true);
    expect(r3.progress).toEqual({ wordsLearned: 4, wordsTotal: 4, sessionsPassed: 2, sessionsRequired: 2 });
    expect(r3.skillComplete).toBe(true);
    expect(r3.crownLevel).toBe(1);
    expect(r3.unlockedSkillIds).toEqual([S2]);
    expect(await crownOf(c, u.userId, S1)).toBe(1);

    // a second complete replays the same reply, progress included; the reply is the stored result
    const again = await complete(c, u, s3.id);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(r3);
    const stored = rowsOf(await c.handle.db.execute(sql`select result from learning_sessions where id = ${s3.id}`))[0]!.result;
    expect((typeof stored === "string" ? JSON.parse(stored) : stored) as unknown).toEqual(r3);
    expect(((await complete(c, u, s1.id)).json() as CompleteReply).progress).toEqual(r1.progress);
  });

  it("B33-AC-2: a passed session of a skill whose words are not all learned counts itself but does not complete it", async () => {
    const c = await boot({ SKILL_COMPLETE_SESSIONS: "1" });
    const u = await signUp(c);
    const [w0, w1, w2, w3] = (await wordsOf(c, S1)).ids as [string, string, string, string];
    for (const w of [w0, w1, w2]) await record(c, u.userId, null, [w], true);
    const s = await createAvoiding(c, u, w3);
    await answerAll(c, u, s, () => true, { id: w3, bs: (await wordsOf(c, S1)).bs.get(w3)! });
    const r = await completeOk(c, u, s.id);
    expect(r.passed).toBe(true);
    expect(r.progress).toEqual({ wordsLearned: 3, wordsTotal: 4, sessionsPassed: 1, sessionsRequired: 1 });
    expect(r.skillComplete).toBe(false);
    expect(r.crownLevel).toBe(0);
    expect(r.unlockedSkillIds).toEqual([]);
  });

  it("B33-AC-2: a skill session of a crowned skill replies the four numbers and skillComplete equal to passed", async () => {
    const c = await boot();
    const u = await signUp(c);
    await setCrown(c, u.userId, S1, 1);
    const s = await create(c, u);
    await answerAll(c, u, s, () => true);
    const r = await completeOk(c, u, s.id);
    expect(r.passed).toBe(true);
    expect(r.skillComplete).toBe(true);
    expect(Object.keys(r.progress as Progress).sort()).toEqual(["sessionsPassed", "sessionsRequired", "wordsLearned", "wordsTotal"]);
    expect(r.progress).toMatchObject({ wordsTotal: 4, sessionsPassed: 1, sessionsRequired: 2 });
    expect(r.progress!.wordsLearned).toBe(await learnedOracle(c, u.userId, S1));
  });

  it("B33-AC-2: a practice session replies progress null, and a second complete replays it; the reply's other keys are the old ones plus progress", async () => {
    const c = await boot();
    const u = await signUp(c);
    await setCrown(c, u.userId, S1, 1);
    const p = await create(c, u, { kind: "practice" });
    expect(p.kind).toBe("practice");
    await answerAll(c, u, p, () => true);
    const res = await complete(c, u, p.id);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as CompleteReply;
    expect(body).toHaveProperty("progress", null);
    expect(body.crownLevel).toBeNull();
    expect(body.skillComplete).toBe(false);
    expect(Object.keys(body).sort()).toEqual([
      "correct",
      "crownLevel",
      "passed",
      "progress",
      "skillComplete",
      "stats",
      "total",
      "unlockedSkillIds",
      "wrong",
    ]);
    const again = await complete(c, u, p.id);
    expect(again.json()).toEqual(body);
    expect(again.json()).toHaveProperty("progress", null);
  });
});

// ---- B33-AC-3: no drift ----------------------------------------------------------------------------------------
describe("B33 no drift", () => {
  it("B33-AC-3: the rule is sessionsPassed >= sessionsRequired and wordsLearned === wordsTotal", async () => {
    const { isSkillComplete } = await loadModule();
    const p = (wordsLearned: number, wordsTotal: number, sessionsPassed: number, sessionsRequired: number) => ({
      wordsLearned,
      wordsTotal,
      sessionsPassed,
      sessionsRequired,
    });
    expect(isSkillComplete(p(4, 4, 2, 2))).toBe(true);
    expect(isSkillComplete(p(4, 4, 3, 2))).toBe(true);
    expect(isSkillComplete(p(4, 4, 1, 2))).toBe(false);
    expect(isSkillComplete(p(3, 4, 2, 2))).toBe(false);
    expect(isSkillComplete(p(3, 4, 5, 2))).toBe(false);
    expect(isSkillComplete(p(0, 4, 0, 1))).toBe(false);
    expect(isSkillComplete(p(2, 2, 1, 1))).toBe(true);
  });

  for (const n of [1, 2, 3]) {
    it(`B33-AC-3: under SKILL_COMPLETE_SESSIONS=${n}, skillComplete equals passed && sessionsPassed >= sessionsRequired && wordsLearned === wordsTotal, over failed and passed sessions, with every word learned or one never right`, async () => {
      const c = await boot({ SKILL_COMPLETE_SESSIONS: String(n) });
      const { ids, bs } = await wordsOf(c, S1);
      const stray = ids[3]!;

      for (const variant of ["all learned", "one word never right"] as const) {
        const u = await signUp(c);
        const avoid = variant === "all learned" ? undefined : { id: stray, bs: bs.get(stray)! };
        for (const w of ids) if (w !== avoid?.id) await record(c, u.userId, null, [w], true);

        const seen: { passed: boolean; complete: boolean; progress: Progress }[] = [];
        // a failed session first, then passed ones until the skill is complete (at most n + 1)
        for (let i = 0; i < n + 2; i++) {
          if (((await crownOf(c, u.userId, S1)) ?? 0) > 0) break;
          const wantPass = i > 0;
          const s = avoid ? await createAvoiding(c, u, avoid.id) : await create(c, u);
          await answerAll(c, u, s, wantPass ? () => true : (e) => e.index < 3, avoid);
          const r = await completeOk(c, u, s.id);
          expect(r.passed, `${variant} #${i}`).toBe(wantPass);
          const p = r.progress as Progress;
          expect(p, `${variant} #${i} progress`).toBeTruthy();
          expect(p.sessionsRequired).toBe(n);
          expect(r.skillComplete, `${variant} #${i} ${JSON.stringify(p)}`).toBe(
            r.passed && p.sessionsPassed >= p.sessionsRequired && p.wordsLearned === p.wordsTotal,
          );
          seen.push({ passed: r.passed, complete: r.skillComplete, progress: p });
        }
        if (variant === "all learned") {
          expect(seen.at(-1)!.complete).toBe(true);
          expect(seen.at(-1)!.progress).toEqual({ wordsLearned: 4, wordsTotal: 4, sessionsPassed: n, sessionsRequired: n });
          expect(seen.filter((s) => s.complete)).toHaveLength(1);
          expect(await crownOf(c, u.userId, S1)).toBe(1);
        } else {
          // enough sessions were passed to meet the count, yet the skill never completes with a word never right
          expect(seen).toHaveLength(n + 2);
          expect(seen.at(-1)!.progress).toEqual({ wordsLearned: 3, wordsTotal: 4, sessionsPassed: n + 1, sessionsRequired: n });
          expect(seen.some((s) => s.complete)).toBe(false);
          expect((await crownOf(c, u.userId, S1)) ?? 0).toBe(0);
        }
      }
    });
  }
});

// ---- B33-AC-4: the progress endpoint -----------------------------------------------------------------------------
type SessionProgressRow = Progress & { skillId: string };

/** A session of `skillId` (`first` if given) with a single-word multiple choice of a word of that skill other than `not`. */
async function singleWord(c: Ctx, u: Learner, first: Session | undefined, skillId: string, not?: string) {
  const own = new Set((await wordsOf(c, skillId)).ids);
  for (let i = 0; i < 40; i++) {
    const session = i === 0 && first ? first : await create(c, u, { skillId });
    const exercise = session.exercises.find(
      (e) => e.type === "multiple_choice" && e.itemIds.length === 1 && own.has(e.itemIds[0]!) && e.itemIds[0] !== not,
    );
    if (exercise) return { session, exercise };
  }
  throw new Error(`no single-word multiple choice of ${skillId} in 40 presses`);
}

/** The same story in a lesson mode; returns what `sessionProgress` said at each step. */
async function story(mode: "fixed" | "sessions") {
  const c = await boot({ LESSON_MODE: mode });
  const u = await signUp(c);
  const steps: Record<string, unknown> = {};
  const list = async () => (await progressReply(c, u)).sessionProgress as SessionProgressRow[];

  const fresh = await progressReply(c, u);
  steps.fresh = fresh.sessionProgress;
  expect(fresh.stats).toMatchObject({ xp: 0, hearts: 5, streak: 0 });
  expect(fresh.skillProgress).toEqual([]);

  // a created session without an answer adds nothing
  const s1 = await create(c, u);
  steps.created = await list();

  // after one answer the skill is listed with the four numbers of the count
  const s1Words = (await wordsOf(c, S1)).ids;
  const w1 = s1Words[1]!;
  const one = await singleWord(c, u, s1, S1, w1);
  await answerOne(c, u, one.session, one.exercise, true);
  steps.answered = await list();
  // the count also reads a fixed lesson's row (another word than the one answered)
  await record(c, u.userId, null, [w1], true);
  steps.fixedRow = await list();

  // a passed session counts in sessionsPassed
  await finish(c, s1.id, { passed: true });
  steps.passed = await list();

  // two more started skills, started later than s1 and in reverse of course order: listed in course order
  await setCrown(c, u.userId, S2, 0);
  await setCrown(c, u.userId, S3, 0);
  for (const skillId of [S3, S2]) {
    const x = await singleWord(c, u, undefined, skillId);
    await answerOne(c, u, x.session, x.exercise, true);
  }
  steps.three = await list();
  steps.threeIds = (steps.three as SessionProgressRow[]).map((r) => r.skillId);

  // after the skill is crowned it is no longer listed; stats and skillProgress are kept
  await setCrown(c, u.userId, S1, 1);
  steps.crowned = await list();
  const after = await progressReply(c, u);
  expect(after.stats).toMatchObject({ userId: u.userId, xp: 0, hearts: 5 });
  expect(after.skillProgress).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ userId: u.userId, skillId: S1, crownLevel: 1, unlocked: true }),
      expect.objectContaining({ userId: u.userId, skillId: S2, crownLevel: 0, unlocked: true }),
    ]),
  );
  expect(after.skillProgress).toHaveLength(3);
  return { steps, c, u };
}

describe("B33 the progress endpoint", () => {
  it("B33-AC-4: sessionProgress is [] for a new learner and for one with only a created session; a skill with one answer is listed with the count's four numbers", async () => {
    const { steps, c, u } = await story("sessions");
    expect(steps.fresh).toEqual([]);
    expect(steps.created).toEqual([]);
    const learned = steps.answered as SessionProgressRow[];
    expect(learned).toHaveLength(1);
    expect(learned[0]).toEqual({ skillId: S1, wordsLearned: 1, wordsTotal: 4, sessionsPassed: 0, sessionsRequired: 2 });
    // the fixed lesson's row adds a second word
    expect((steps.fixedRow as SessionProgressRow[])[0]).toEqual({
      skillId: S1,
      wordsLearned: 2,
      wordsTotal: 4,
      sessionsPassed: 0,
      sessionsRequired: 2,
    });
    expect((steps.passed as SessionProgressRow[])[0]).toEqual({ skillId: S1, wordsLearned: 2, wordsTotal: 4, sessionsPassed: 1, sessionsRequired: 2 });
    // the endpoint's numbers are the count's
    const { skillProgress } = await loadModule();
    for (const row of steps.three as SessionProgressRow[]) {
      const { skillId, ...numbers } = row;
      expect(numbers).toEqual(await skillProgress(c.handle.db, u.userId, skillId, c.settings));
    }
  });

  it("B33-AC-4: two or more started skills are listed in course order, whatever the order they were started in", async () => {
    const { steps } = await story("sessions");
    expect(steps.threeIds).toEqual([S1, S2, S3]);
    expect((steps.three as SessionProgressRow[]).find((r) => r.skillId === S3)).toMatchObject({ wordsTotal: 2, sessionsPassed: 0 });
    expect((steps.three as SessionProgressRow[]).find((r) => r.skillId === S2)).toMatchObject({ wordsTotal: 4, sessionsPassed: 0 });
  });

  it("B33-AC-4: a crowned skill is no longer listed, an uncrowned one still is; stats and skillProgress are kept", async () => {
    const { steps } = await story("sessions");
    expect((steps.crowned as SessionProgressRow[]).map((r) => r.skillId)).toEqual([S2, S3]);
  });

  it("B33-AC-4: the list is the same in fixed and sessions lesson mode", async () => {
    const a = await story("fixed");
    const b = await story("sessions");
    expect((a.steps.answered as unknown[]).length).toBe(1);
    expect(a.steps.created).toEqual([]);
    for (const k of ["fresh", "created", "answered", "fixedRow", "passed", "three", "threeIds", "crowned"]) {
      expect(a.steps[k], k).toEqual(b.steps[k]);
    }
  });

  it("B33-AC-4: a skill is listed only once a session of it has a recorded answer, not for a crown-0 row or a fixed lesson's row alone", async () => {
    const c = await boot({ LESSON_MODE: "sessions" });
    const u = await signUp(c);
    const list = async () => (await progressReply(c, u)).sessionProgress as SessionProgressRow[];
    // S2 is unlocked with crown 0 (as a crown of S1 leaves it) and has a fixed lesson's answer on one of its words, but no session
    await setCrown(c, u.userId, S2, 0);
    const w = (await wordsOf(c, S2)).ids[0]!;
    await record(c, u.userId, null, [w], true);
    expect((await list()).map((r) => r.skillId)).not.toContain(S2);
    // a created session of S2 without an answer adds nothing either
    const x = await singleWord(c, u, undefined, S2, w);
    expect((await list()).map((r) => r.skillId)).not.toContain(S2);
    // one answered exercise of a session of S2 starts it
    await answerOne(c, u, x.session, x.exercise, true);
    const row = (await list()).find((r) => r.skillId === S2);
    expect(row).toEqual({ skillId: S2, wordsLearned: 2, wordsTotal: 4, sessionsPassed: 0, sessionsRequired: expect.any(Number) });
    const { skillId, ...numbers } = row!;
    const { skillProgress } = await loadModule();
    expect(numbers).toEqual(await skillProgress(c.handle.db, u.userId, skillId, c.settings));
  });
  it("B33-AC-4: sessionProgress lists only the learner's own started skills, not another learner's", async () => {
    const c = await boot({ LESSON_MODE: "sessions" });
    const u = await signUp(c);
    const v = await signUp(c);
    const list = async (l: Learner) => (await progressReply(c, l)).sessionProgress as SessionProgressRow[];
    // v starts S3 (crown 0, unlocked) with one answered exercise of a session
    await setCrown(c, v.userId, S3, 0);
    const x = await singleWord(c, v, undefined, S3);
    await answerOne(c, v, x.session, x.exercise, true);
    expect((await list(v)).map((r) => r.skillId)).toEqual([S3]);
    // u has started nothing: v's session is not u's
    expect(await list(u)).toEqual([]);
  });

  it("B33-AC-4: started skills are listed in course order (unit order, then skill order), not in the order the rows were inserted", async () => {
    const c = await boot({ LESSON_MODE: "sessions" });
    const u = await signUp(c);
    // the course is now S3, S4, S1, S2 in course order, although the rows were inserted as S1, S2, S3, S4
    await c.handle.db.execute(sql`update units set order_index = 3 - order_index`);
    await c.handle.db.execute(sql`update skills set order_index = 3 - order_index`);
    for (const id of [S1, S2, S3]) await setCrown(c, u.userId, id, 0);
    for (const id of [S1, S2, S3]) {
      const x = await singleWord(c, u, undefined, id);
      await answerOne(c, u, x.session, x.exercise, true);
    }
    // units: u2 (S3, S4) now first; skills inside each unit reversed: S2 before S1
    expect(((await progressReply(c, u)).sessionProgress as SessionProgressRow[]).map((r) => r.skillId)).toEqual([S3, S2, S1]);
  });
});
