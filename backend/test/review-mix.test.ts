import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp, type BuildAppOptions } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { userSkillProgress } from "../src/db/schema.js";
import { loadLearningSettings, type LearningSettings } from "../src/learning-settings.js";
import { getMemoryScheme, recordMemory } from "../src/services/memory.js";
import { seedCourse, type AudioManifest, type RawCourse } from "../scripts/seed-course.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

// B32: review mixed into skill sessions, and the review-only practice session. The in-test course has three skills:
// S1 (six words, two sentences; the skill that is crowned and reviewed), S2 (four words; the session's own skill) and
// S3 (three words, the last without a recording, so a practice session over it runs out of kinds before twelve).
// Memory rows are written with B29's `recordMemory` at chosen past times, so the fake clock stays at FIXED (a jump of
// more than 15 minutes would expire the sign-up token). The review exercises are observed through the routes: they
// are the exercises that carry `skillId`, and the share setting picks how many of the candidates are taken, so the
// set of the first r candidates is read from the plan for each r.

const FIXED = new Date("2026-03-10T12:00:00.000Z");
const AUDIO_BASE = "https://audio.example.test/audio";
const VOICE = "bs-BA-GoranNeural";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;

const S1 = "b32-s1";
const S2 = "b32-s2";
const S3 = "b32-s3";
const INSTRUCTION_KEYS = ["translate", "translate_sentence", "choose_word", "listen", "match", "build", "say"];

const WORDS: Record<string, { bs: string; en: string; audio?: boolean }[]> = {
  [S1]: [
    { bs: "kuća", en: "house" },
    { bs: "pas", en: "dog" },
    { bs: "mačka", en: "cat" },
    { bs: "riba", en: "fish" },
    { bs: "ptica", en: "bird" },
    { bs: "konj", en: "horse" },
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
    { bs: "stolica", en: "chair", audio: false },
  ],
};
// S1's sentences: the first has the words kuća and riba (the unseen fourth word keeps it from being a candidate while
// riba is unseen), the second only konj (the sixth word).
const SENTENCES = [
  { bs: "Kuća i riba.", en: "The house and the fish.", words: ["kuća", "riba"] },
  { bs: "Konj spava.", en: "The horse sleeps.", words: ["konj"] },
];

const a = (n: number) => `${S1}-vocab-${n}`;
const b = (n: number) => `${S2}-vocab-${n}`;
const c3 = (n: number) => `${S3}-vocab-${n}`;
const sen = (n: number) => `${S1}-sentence-${n}`;
const S1_ITEMS = [1, 2, 3, 4, 5, 6].map(a).concat([sen(1), sen(2)]);
const S3_ITEMS = [1, 2, 3].map(c3);

function course(): { course: RawCourse; manifest: AudioManifest } {
  const manifest: AudioManifest = {};
  for (const list of Object.values(WORDS))
    for (const w of list) if (w.audio !== false) manifest[`h-${w.bs}`] = { url: `${w.bs}.mp3`, text: w.bs, voice: VOICE };
  SENTENCES.forEach((s, i) => (manifest[`h-sentence-${i}`] = { url: `sentence-${i}.mp3`, text: s.bs, voice: VOICE }));
  const skill = (id: string, order: number) => ({
    id,
    order,
    title: id,
    titleEn: id,
    grammarTip: "tip",
    reviewStatus: "reviewed" as const,
    lessons: [{ id: `${id}-l1`, order: 1, title: "Lesson", exercises: [] }],
    vocab: WORDS[id]!.map((w) => ({ bs: w.bs, en: w.en })),
    sentences: id === S1 ? SENTENCES : [],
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
    units: [unit("b32-u1", 1, [skill(S1, 1), skill(S2, 2)]), unit("b32-u2", 2, [skill(S3, 1)])],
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
let ctx: Ctx | undefined;
const extraApps: FastifyInstance[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED);
});

afterEach(async () => {
  vi.useRealTimers();
  for (const x of extraApps.splice(0)) await x.close();
  await ctx?.app?.close();
  await ctx?.handle.close();
  ctx = undefined;
});

function buildWith(handle: DbHandle, settings: LearningSettings): FastifyInstance {
  const options = { logger: false, learningSettings: settings };
  return buildApp({ db: handle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() }, options as BuildAppOptions);
}

async function boot(env: Record<string, string> = {}): Promise<Ctx> {
  const handle = await createTestDb();
  const settings = settingsOf(env);
  const app = buildWith(handle, settings);
  await app.ready();
  const { course: raw, manifest } = course();
  await seedCourse(handle.db, raw, manifest, { audioBaseUrl: AUDIO_BASE });
  ctx = { handle, app, settings };
  return ctx;
}

/** Another app over the same database with other settings (the tokens of the first one are valid in it). */
async function appWith(c: Ctx, env: Record<string, string>): Promise<{ app: FastifyInstance; settings: LearningSettings }> {
  const settings = settingsOf(env);
  const app = buildWith(c.handle, settings);
  extraApps.push(app);
  await app.ready();
  return { app, settings };
}

let userCount = 0;
type Learner = { userId: string; token: string };
async function signUp(app: FastifyInstance): Promise<Learner> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `b32-learner-${++userCount}@example.com`, password: "password1" },
  });
  const body = res.json() as { user: { id: string }; accessToken: string };
  return { userId: body.user.id, token: body.accessToken };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

type Exercise = { id: string; index: number; type: string; payload: Record<string, any>; itemIds: string[]; skillId?: string };
type Session = {
  id: string;
  kind: string;
  skillId: string | null;
  reviewStatus: string;
  exercises: Exercise[];
  answers: { index: number; correct: boolean }[];
  completedAt: string | null;
};

async function press(app: FastifyInstance, token: string, payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/sessions", headers: auth(token), payload });
}

async function create(app: FastifyInstance, token: string, payload: Record<string, unknown>): Promise<Session> {
  const res = await press(app, token, payload);
  expect(res.statusCode, `${JSON.stringify(payload)}: ${res.body}`).toBe(201);
  return (res.json() as { session: Session }).session;
}

async function read(app: FastifyInstance, token: string, id: string): Promise<Session> {
  const res = await app.inject({ method: "GET", url: `/api/sessions/${id}`, headers: auth(token) });
  expect(res.statusCode).toBe(200);
  return (res.json() as { session: Session }).session;
}

async function countSessions(cx: Ctx): Promise<number> {
  return Number(rowsOf(await cx.handle.db.execute(sql`select count(*)::int as n from learning_sessions`))[0]!.n);
}

/** The review exercises of a session: those that carry a skill. */
const reviewOf = (s: Session) => s.exercises.filter((e) => "skillId" in e);
const ownOf = (s: Session) => s.exercises.filter((e) => !("skillId" in e));
const idsOf = (list: Exercise[]) => list.flatMap((e) => e.itemIds).sort();

// ---- progress and memory ---------------------------------------------------------------------------------------
async function setProgress(cx: Ctx, userId: string, skillId: string, crownLevel: number) {
  await cx.handle.db.insert(userSkillProgress).values({ userId, skillId, crownLevel, unlocked: true });
}

const ago = (days: number, hours = 0) => new Date(FIXED.getTime() - days * DAY - hours * HOUR);
type Step = [Date, boolean];

/** Writes B29's memory for one item, one answer after the other, at the given times. */
async function remember(cx: Ctx, userId: string, itemId: string, steps: Step[]) {
  const scheme = getMemoryScheme(cx.settings);
  for (const [at, correct] of steps) await recordMemory(cx.handle.db, userId, [itemId], null, correct, at, scheme);
}

/** Right on three days in a row, the last `days` ago: strength 4, last seen then, next due `7 - days` days from now. */
const strong = (days: number): Step[] => [
  [ago(days + 2), true],
  [ago(days + 1), true],
  [ago(days), true],
];
/** Right once, `days` ago: strength 2, so weak, and due one day later. */
const once = (days: number): Step[] => [[ago(days), true]];

/**
 * The candidates scenario of skill one: a2 due (next due 17 days ago), a1 due and weak (5 days ago), a4 and a5 unseen,
 * the second sentence unseen with its word seen, the first sentence unseen with a4 not seen, a3 weak and not due, a6
 * strong and not due. Candidates, in order: a2, a1, a4, a5, sentence 2, a3. Skill two's b1 and skill three's c1 are due
 * too, but are not crowned (b1 is the session's own skill).
 */
async function seedCandidates(cx: Ctx, userId: string) {
  await setProgress(cx, userId, S1, 1);
  await setProgress(cx, userId, S2, 0);
  await remember(cx, userId, a(1), once(6));
  await remember(cx, userId, a(2), [[ago(30), true], [ago(20), true]]);
  await remember(cx, userId, a(3), [[ago(0, 1), true]]);
  await remember(cx, userId, a(6), strong(1));
  await remember(cx, userId, b(1), once(6));
  await remember(cx, userId, c3(1), once(6));
}
const CANDIDATES = [a(2), a(1), a(4), a(5), sen(2), a(3)];

/** The ids of the review exercises of a skill-two session with the first `r` candidates taken, sorted. */
async function reviewIdsWith(cx: Ctx, token: string, share: string): Promise<string[]> {
  const { app } = await appWith(cx, { SESSION_LENGTH: "12", SESSION_REVIEW_SHARE: share });
  const s = await create(app, token, { skillId: S2 });
  return idsOf(reviewOf(s));
}

// ---- answers ---------------------------------------------------------------------------------------------------
type Pair = { bs: string; en: string };
let attemptSeq = 0;
async function addAttempt(cx: Ctx, userId: string, exerciseId: string, phrase: string, score: number, at: Date) {
  await cx.handle.db.execute(sql`
    insert into pronunciation_attempts (id, user_id, exercise_id, target_phrase, transcript, score, per_word, created_at)
    values (${`b32-pa-${++attemptSeq}`}, ${userId}, ${exerciseId}, ${phrase}, ${phrase}, ${score}, ${JSON.stringify([])}::jsonb, ${at.toISOString()}::timestamptz)`);
}

async function answerFor(cx: Ctx, userId: string, e: Exercise, right: boolean): Promise<Record<string, unknown>> {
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
      return { attempts: [{ bs: pairs[0]!.bs, en: pairs[1]!.en }, ...pairs] };
    }
    case "speak":
      if (right) await addAttempt(cx, userId, e.id, p.targetPhrase, 85, new Date(Date.now() - MIN));
      return {};
  }
  throw new Error(`unknown type ${e.type}`);
}

async function answerAll(cx: Ctx, u: Learner, s: Session, right: (e: Exercise) => boolean) {
  for (const e of s.exercises) {
    const res = await cx.app.inject({
      method: "POST",
      url: `/api/sessions/${s.id}/answers`,
      headers: auth(u.token),
      payload: { index: e.index, answer: await answerFor(cx, u.userId, e, right(e)) },
    });
    expect(res.statusCode, `${e.type} #${e.index}`).toBe(200);
    expect((res.json() as { correct: boolean }).correct, `${e.type} #${e.index}`).toBe(right(e));
  }
}

async function statsOf(cx: Ctx, userId: string) {
  const r = rowsOf(await cx.handle.db.execute(sql`select xp, streak, hearts from user_stats where user_id = ${userId}`))[0]!;
  return { xp: Number(r.xp), streak: Number(r.streak), hearts: Number(r.hearts) };
}

async function progressOf(cx: Ctx, userId: string) {
  return rowsOf(
    await cx.handle.db.execute(
      sql`select skill_id, crown_level, unlocked from user_skill_progress where user_id = ${userId} order by skill_id`,
    ),
  ).map((r) => ({ skillId: String(r.skill_id), crown: Number(r.crown_level), unlocked: r.unlocked as boolean }));
}

async function setReview(cx: Ctx, where: { skillId: string } | { itemId: string } | "all", status: "reviewed" | "unreviewed") {
  const db = cx.handle.db;
  if (where === "all") await db.execute(sql`update pool_items set review_status = ${status}`);
  else if ("skillId" in where) await db.execute(sql`update pool_items set review_status = ${status} where skill_id = ${where.skillId}`);
  else await db.execute(sql`update pool_items set review_status = ${status} where id = ${where.itemId}`);
}

// =====================================================================================================================
describe("B32 candidates", () => {
  it("B32-AC-1: the candidates are the due ones oldest first (a due weak one among them), the unseen ones in pool order, then the weak one; an unseen sentence with an unseen word and the items of an uncrowned skill are none", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    // r = 1..6 takes the first r candidates; a seventh is not there (sentence one, b-words and c-words are no candidates)
    const shares: [string, number][] = [["0.08", 1], ["0.17", 2], ["0.25", 3], ["0.33", 4], ["0.42", 5], ["0.5", 6], ["0.58", 6]];
    for (const [share, r] of shares) {
      expect(await reviewIdsWith(cx, u.token, share), `share ${share}`).toEqual([...CANDIDATES.slice(0, r)].sort());
    }
  });

  it("B32-AC-1: an unseen sentence is a candidate once its words are seen, after the unseen words; a seen sentence is not unseen", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    // every word seen and not due or weak, except a1 due: the candidates are a1, then both unseen sentences in pool order
    for (const n of [1, 2, 3, 4, 5, 6]) await remember(cx, u.userId, a(n), n === 1 ? once(6) : strong(1));
    expect(await reviewIdsWith(cx, u.token, "0.08")).toEqual([a(1)]);
    expect(await reviewIdsWith(cx, u.token, "0.17")).toEqual([a(1), sen(1)].sort());
    expect(await reviewIdsWith(cx, u.token, "0.25")).toEqual([a(1), sen(1), sen(2)].sort());
    expect(await reviewIdsWith(cx, u.token, "0.5")).toEqual([a(1), sen(1), sen(2)].sort());
    await remember(cx, u.userId, sen(1), strong(1));
    expect(await reviewIdsWith(cx, u.token, "0.5")).toEqual([a(1), sen(2)].sort());
  });

  it("B32-AC-1: the unseen items of several crowned skills come by course order, then pool position", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    await setProgress(cx, u.userId, S3, 1);
    // nothing seen: skill one's six words, then skill three's words (its sentences-free pool); sentences need seen words
    expect(await reviewIdsWith(cx, u.token, "0.58")).toEqual([1, 2, 3, 4, 5, 6].map(a).concat(c3(1)).sort());
    expect(await reviewIdsWith(cx, u.token, "0.5")).toEqual([1, 2, 3, 4, 5, 6].map(a).sort());
  });
});

describe("B32 candidates: weak order", () => {
  it("B32-AC-1: the weak, not-due candidates come weakest first, not in pool order", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    // a1 (first in the pool): wrong, wrong, right, right on four days ending yesterday: strength 3, recent "0011" (two
    // misses, so weak), next due 3 days after yesterday, so not due. a2: right once an hour ago: strength 2 (weak), next
    // due a day after that, so not due. Both are weak and not due, and a2 is the weaker, against the pool order; every
    // other item of skill one is seen, strong and not due, so these two are the only candidates.
    await remember(cx, u.userId, a(1), [[ago(4), false], [ago(3), false], [ago(2), true], [ago(1), true]]);
    await remember(cx, u.userId, a(2), [[ago(0, 1), true]]);
    for (const id of [a(3), a(4), a(5), a(6), sen(1), sen(2)]) await remember(cx, u.userId, id, strong(1));
    expect(await reviewIdsWith(cx, u.token, "0.08")).toEqual([a(2)]);
    expect(await reviewIdsWith(cx, u.token, "0.17")).toEqual([a(1), a(2)].sort());
  });
});

describe("B32 candidates: a seen sentence", () => {
  it("B32-AC-1: a seen sentence, due or weak, is a candidate only when every word of it is seen; it still comes up in practice as a seen item", async () => {
    const cx = await boot();
    const due = await signUp(cx.app);
    const weak = await signUp(cx.app);
    for (const [u, steps] of [[due, once(6)], [weak, [[ago(0, 1), true]] as Step[]]] as [Learner, Step[]][]) {
      await setProgress(cx, u.userId, S1, 1);
      await setProgress(cx, u.userId, S2, 0);
      // every word strong and not due except a4 (riba), which has no memory row; sentence one (kuća, riba) has a memory
      // row: due in the first learner's case, weak and not due in the second's. Sentence two (konj) is seen and strong.
      for (const n of [1, 2, 3, 5, 6]) await remember(cx, u.userId, a(n), strong(1));
      await remember(cx, u.userId, sen(1), steps);
      await remember(cx, u.userId, sen(2), strong(1));
      // the only candidate is the unseen a4: sentence one is held back by its unseen word
      expect(await reviewIdsWith(cx, u.token, "0.58"), u.userId).toEqual([a(4)]);
      const { app } = await appWith(cx, { SESSION_LENGTH: "12", SESSION_REVIEW_SHARE: "0" });
      const p = await create(app, u.token, { kind: "practice" });
      expect(idsOf(p.exercises), u.userId).toContain(sen(1));
    }
  });
});

describe("B32 mixed in", () => {
  it("B32-AC-2: a session of skill two has three review exercises of skill one's first candidates, each with skillId one after itemIds, and nine of skill two with none; with one candidate one and eleven; with skill one not crowned none", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    const s = await create(cx.app, u.token, { skillId: S2 });
    expect(s.kind).toBe("skill");
    expect(s.skillId).toBe(S2);
    expect(s.exercises).toHaveLength(12);
    const review = reviewOf(s);
    expect(review).toHaveLength(3);
    expect(idsOf(review)).toEqual([a(2), a(1), a(4)].sort());
    for (const e of review) {
      expect(e.skillId).toBe(S1);
      expect(Object.keys(e)).toEqual(["id", "index", "type", "payload", "itemIds", "skillId"]);
    }
    const own = ownOf(s);
    expect(own).toHaveLength(9);
    for (const e of own) {
      expect(Object.keys(e)).toEqual(["id", "index", "type", "payload", "itemIds"]);
      for (const id of e.itemIds) expect(id.startsWith(`${S2}-`), id).toBe(true);
    }
    expect(s.exercises.map((e) => e.id)).toEqual(s.exercises.map((_, i) => `${s.id}:${i}`));
    expect(await read(cx.app, u.token, s.id)).toEqual(s);

    // one candidate: a4 is the only unseen item, the first sentence is held back by it, the rest is seen and strong
    const v = await signUp(cx.app);
    await setProgress(cx, v.userId, S1, 1);
    await setProgress(cx, v.userId, S2, 0);
    for (const id of [a(1), a(2), a(3), a(5), a(6), sen(2)]) await remember(cx, v.userId, id, strong(1));
    const one = await create(cx.app, v.token, { skillId: S2 });
    expect(one.exercises).toHaveLength(12);
    expect(reviewOf(one)).toHaveLength(1);
    expect(reviewOf(one)[0]!.itemIds).toEqual([a(4)]);
    expect(reviewOf(one)[0]!.skillId).toBe(S1);
    expect(ownOf(one)).toHaveLength(11);

    // skill one not crowned: its due words are no candidates
    const w = await signUp(cx.app);
    await setProgress(cx, w.userId, S1, 0);
    await setProgress(cx, w.userId, S2, 0);
    await remember(cx, w.userId, a(2), [[ago(30), true], [ago(20), true]]);
    const none = await create(cx.app, w.token, { skillId: S2 });
    expect(none.exercises).toHaveLength(12);
    expect(reviewOf(none)).toHaveLength(0);
    for (const e of none.exercises) expect(Object.keys(e)).toEqual(["id", "index", "type", "payload", "itemIds"]);
  });

  it("B32-AC-2: the review exercise of another crowned skill is marked with that skill", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    await setProgress(cx, u.userId, S3, 1);
    const { app } = await appWith(cx, { SESSION_REVIEW_SHARE: "0.58" });
    const s = await create(app, u.token, { skillId: S2 });
    const review = reviewOf(s);
    expect(review).toHaveLength(7);
    for (const e of review) expect(e.skillId, e.itemIds[0]).toBe(e.itemIds[0]!.startsWith(`${S3}-`) ? S3 : S1);
    expect(review.filter((e) => e.skillId === S3).map((e) => e.itemIds[0])).toEqual([c3(1)]);
  });

  it("B32-AC-2: the review share and the session length decide how many are taken: share 0 none, share 1 all of a short session", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    const zero = await appWith(cx, { SESSION_REVIEW_SHARE: "0" });
    expect(reviewOf(await create(zero.app, u.token, { skillId: S2 }))).toHaveLength(0);
    const four = await appWith(cx, { SESSION_LENGTH: "4", SESSION_REVIEW_SHARE: "1" });
    const s = await create(four.app, u.token, { skillId: S2 });
    expect(s.exercises).toHaveLength(4);
    expect(idsOf(reviewOf(s))).toEqual([a(2), a(1), a(4), a(5)].sort());
  });
});

describe("B32 practice", () => {
  it("B32-AC-3: a practice session holds the candidates first, then the other seen items of crowned skills oldest first, and none of an uncrowned skill; it is kind practice with no skill, whatever the review share", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    // a1 due; sentences one and two unseen with their words seen; the other words seen strong, last seen 6, 5, 4, 3, 2 days ago
    await remember(cx, u.userId, a(1), once(6));
    await remember(cx, u.userId, a(5), strong(6));
    await remember(cx, u.userId, a(2), strong(5));
    await remember(cx, u.userId, a(6), strong(4));
    await remember(cx, u.userId, a(3), strong(3));
    await remember(cx, u.userId, a(4), strong(2));
    await remember(cx, u.userId, b(1), once(6));
    const { app } = await appWith(cx, { SESSION_LENGTH: "5", SESSION_REVIEW_SHARE: "0" });
    const s = await create(app, u.token, { kind: "practice" });
    expect(s.kind).toBe("practice");
    expect(s.skillId).toBeNull();
    expect(s.exercises).toHaveLength(5);
    expect(idsOf(s.exercises)).toEqual([a(1), sen(1), sen(2), a(5), a(2)].sort());
    for (const e of s.exercises) expect(e.skillId).toBe(S1);
    const row = rowsOf(await cx.handle.db.execute(sql`select kind, skill_id from learning_sessions where id = ${s.id}`))[0]!;
    expect(row).toMatchObject({ kind: "practice", skill_id: null });
    expect(await read(app, u.token, s.id)).toEqual(s);
    // a second press gives a second session
    const t = await create(app, u.token, { kind: "practice" });
    expect(t.id).not.toBe(s.id);
    expect(await countSessions(cx)).toBe(2);
  });

  it("B32-AC-3: answering and completing a practice session gives xp, hearts and the streak, changes no crown or unlock, and replies crownLevel null, skillComplete false and unlockedSkillIds []", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    const progressBefore = await progressOf(cx, u.userId);
    const before = await statsOf(cx, u.userId);
    expect(before).toMatchObject({ xp: 0, hearts: 5, streak: 0 });
    const s = await create(cx.app, u.token, { kind: "practice" });
    expect(s.kind).toBe("practice");
    expect(s.skillId).toBeNull();
    expect(s.exercises.length).toBeGreaterThanOrEqual(7);
    expect(s.exercises.length).toBeLessThanOrEqual(12);
    const owned = new Set(S1_ITEMS);
    for (const e of s.exercises) for (const id of e.itemIds) expect(owned.has(id), id).toBe(true);
    await answerAll(cx, u, s, (e) => e.index >= 2);
    const res = await cx.app.inject({ method: "POST", url: `/api/sessions/${s.id}/complete`, headers: auth(u.token) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      stats: { xp: number; hearts: number; streak: number };
      passed: boolean;
      correct: number;
      wrong: number;
      total: number;
      skillComplete: boolean;
      crownLevel: number | null;
      unlockedSkillIds: string[];
    };
    expect(body).toMatchObject({ passed: true, correct: s.exercises.length - 2, wrong: 2, total: s.exercises.length });
    expect(body.crownLevel).toBeNull();
    expect(body.skillComplete).toBe(false);
    expect(body.unlockedSkillIds).toEqual([]);
    expect(Object.keys(body).sort()).toEqual(["correct", "crownLevel", "passed", "progress", "skillComplete", "stats", "total", "unlockedSkillIds", "wrong"]);
    expect(body.stats).toMatchObject({ xp: 10 * body.correct, hearts: 3, streak: 1 });
    expect(await statsOf(cx, u.userId)).toEqual({ xp: 10 * body.correct, hearts: 3, streak: 1 });
    expect(await progressOf(cx, u.userId)).toEqual(progressBefore);
    // completing again gives the stored result
    const again = await cx.app.inject({ method: "POST", url: `/api/sessions/${s.id}/complete`, headers: auth(u.token) });
    expect(again.json()).toEqual(body);
  });

  it("B32-AC-3: a crowned skill of three words fills the session by the top-up and it stays shorter than twelve", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S3, 1);
    await remember(cx, u.userId, c3(1), strong(3));
    await remember(cx, u.userId, c3(2), strong(2));
    await remember(cx, u.userId, c3(3), strong(1));
    const s = await create(cx.app, u.token, { kind: "practice" });
    expect(s.kind).toBe("practice");
    // three review exercises and the top-up of their other kinds (the third word has no recording, so no listen kind)
    expect(s.exercises.length).toBeGreaterThan(3);
    expect(s.exercises.length).toBeLessThan(12);
    for (const e of s.exercises) for (const id of e.itemIds) expect(S3_ITEMS.includes(id), id).toBe(true);
    for (const id of S3_ITEMS) expect(s.exercises.some((e) => e.itemIds.includes(id)), id).toBe(true);
  });

  it("B32-AC-3: the session routes work in either LESSON_MODE, review and practice alike", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    for (const mode of ["fixed", "sessions"]) {
      const { app } = await appWith(cx, { LESSON_MODE: mode });
      const mixed = await create(app, u.token, { skillId: S2 });
      expect(reviewOf(mixed), mode).toHaveLength(3);
      const practice = await create(app, u.token, { kind: "practice" });
      expect(practice.kind, mode).toBe("practice");
    }
  });
});

describe("B32 body", () => {
  it("B32-AC-3: both skillId and kind, or neither, is 400 and stores nothing; either alone is 201", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await seedCandidates(cx, u.userId);
    for (const payload of [{ skillId: S2, kind: "practice" }, { skillId: S1, kind: "practice" }, {}]) {
      const res = await press(cx.app, u.token, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(await countSessions(cx)).toBe(0);
    expect((await press(cx.app, u.token, { kind: "practice" })).statusCode).toBe(201);
    expect((await press(cx.app, u.token, { skillId: S2 })).statusCode).toBe(201);
    expect(await countSessions(cx)).toBe(2);
  });
});

describe("B32 review status", () => {
  it("B32-AC-5: a session of a reviewed skill with an unreviewed skill's review exercise is unreviewed; with both reviewed, reviewed", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S1, 1);
    await setProgress(cx, u.userId, S2, 0);
    // one candidate, a4, so the review exercise is always of it
    for (const id of [a(1), a(2), a(3), a(5), a(6), sen(2)]) await remember(cx, u.userId, id, strong(1));

    await setReview(cx, "all", "reviewed");
    const reviewed = await create(cx.app, u.token, { skillId: S2 });
    expect(reviewOf(reviewed)).toHaveLength(1);
    expect(reviewed.reviewStatus).toBe("reviewed");

    await setReview(cx, { skillId: S1 }, "unreviewed");
    const skillOne = await create(cx.app, u.token, { skillId: S2 });
    expect(reviewOf(skillOne)).toHaveLength(1);
    expect(skillOne.reviewStatus).toBe("unreviewed");
    expect((await read(cx.app, u.token, skillOne.id)).reviewStatus).toBe("unreviewed");

    await setReview(cx, "all", "reviewed");
    expect((await create(cx.app, u.token, { skillId: S2 })).reviewStatus).toBe("reviewed");
    // only the reviewed exercise's own item unreviewed
    await setReview(cx, { itemId: a(4) }, "unreviewed");
    const one = await create(cx.app, u.token, { skillId: S2 });
    expect(reviewOf(one)[0]!.itemIds).toEqual([a(4)]);
    expect(one.reviewStatus).toBe("unreviewed");
    // and the earlier session is unreviewed now too: the status is read, not stored
    expect((await read(cx.app, u.token, reviewed.id)).reviewStatus).toBe("unreviewed");
    await setReview(cx, "all", "reviewed");
    expect((await read(cx.app, u.token, reviewed.id)).reviewStatus).toBe("reviewed");
  });

  it("B32-AC-5: a practice session is unreviewed when any item it shows is unreviewed, reviewed when all are", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    await setProgress(cx, u.userId, S3, 1);
    for (const n of [1, 2, 3]) await remember(cx, u.userId, c3(n), strong(n));
    const s = await create(cx.app, u.token, { kind: "practice" });
    expect(s.reviewStatus).toBe("reviewed");
    await setReview(cx, { skillId: S3 }, "unreviewed");
    expect((await create(cx.app, u.token, { kind: "practice" })).reviewStatus).toBe("unreviewed");
    expect((await read(cx.app, u.token, s.id)).reviewStatus).toBe("unreviewed");
  });
});

describe("B32 nothing to practise", () => {
  it("B32-AC-3: a learner with no crowned skill gets 409 Nothing to practise yet, and nothing is stored", async () => {
    const cx = await boot();
    const u = await signUp(cx.app);
    const fresh = await press(cx.app, u.token, { kind: "practice" });
    expect(fresh.statusCode).toBe(409);
    expect(fresh.body).toContain("Nothing to practise yet");
    // a skill unlocked or begun is not completed
    await setProgress(cx, u.userId, S1, 0);
    const begun = await press(cx.app, u.token, { kind: "practice" });
    expect(begun.statusCode).toBe(409);
    expect(begun.body).toContain("Nothing to practise yet");
    expect(await countSessions(cx)).toBe(0);
  });
});
