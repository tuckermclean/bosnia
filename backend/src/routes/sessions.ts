import type { FastifyInstance } from "fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import type { LearningSettings } from "../learning-settings.js";
import type { Db } from "../db/client.js";
import {
  answerResults,
  learningSessions,
  poolItems,
  pronunciationAttempts,
  skills,
  units,
  userSkillProgress,
  userStats,
} from "../db/schema.js";
import { HttpError, requireAuth, userIdOf } from "../http.js";
import { assembleSession } from "../services/assembler.js";
import type { PoolItem } from "../services/exercise-templates.js";
import { getMemoryScheme, loadMemory, recordMemory } from "../services/memory.js";
import { isSkillUnlocked } from "../services/progression.js";
import { applyHeartRegen, awardCrown, computeStreak } from "./progress.js";

const PASS_RATIO = 0.6;
const SPEAK_PASS_SCORE = 60;

type Answer = { choice: string } | { tiles: string[] } | { attempts: { bs: string; en: string }[] } | Record<string, never>;
type Pair = { bs: string; en: string };

/** The answer schema an exercise type takes. */
function answerSchema(type: string) {
  switch (type) {
    case "multiple_choice":
    case "listen_choose":
      return z.object({ choice: z.string() }).strict();
    case "word_bank":
      return z.object({ tiles: z.array(z.string()).min(1) }).strict();
    case "match_pairs":
      return z
        .object({ attempts: z.array(z.object({ bs: z.string(), en: z.string() })).min(1) })
        .strict();
    default:
      return z.object({}).strict();
  }
}

function expectedOf(e: SessionRow["plan"][number]): unknown {
  switch (e.type) {
    case "match_pairs":
      return e.payload.pairs;
    case "speak":
      return e.payload.targetPhrase;
    default:
      return e.payload.answer;
  }
}

type SessionRow = typeof learningSessions.$inferSelect;

/** The session as the app sees it: never the seed, template kinds or sourceIds. */
async function sessionView(deps: AppDeps, row: SessionRow) {
  const { db } = deps;
  const ids = new Set<string>();
  for (const e of row.plan) for (const id of [...e.itemIds, ...e.sourceIds]) ids.add(id);
  const reviewed = new Set<string>();
  if (ids.size > 0) {
    const found = await db
      .select({ id: poolItems.id, reviewStatus: poolItems.reviewStatus })
      .from(poolItems)
      .where(inArray(poolItems.id, [...ids]));
    for (const r of found) if (r.reviewStatus === "reviewed") reviewed.add(r.id);
  }
  const reviewStatus = [...ids].every((id) => reviewed.has(id)) ? "reviewed" : "unreviewed";

  const results = await db
    .select({ exerciseId: answerResults.exerciseId, correct: answerResults.correct })
    .from(answerResults)
    .where(and(eq(answerResults.sessionId, row.id), eq(answerResults.userId, row.userId)));
  const answers = results
    .map((r) => ({ index: Number(r.exerciseId.slice(r.exerciseId.lastIndexOf(":") + 1)), correct: r.correct }))
    .sort((a, b) => a.index - b.index);

  return {
    id: row.id,
    kind: row.kind,
    skillId: row.skillId,
    reviewStatus,
    exercises: row.plan.map((e, index) => ({
      id: `${row.id}:${index}`,
      index,
      type: e.type,
      payload: e.payload,
      itemIds: e.itemIds,
    })),
    answers,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

/** The session routes: create, read, answer and complete. */
export function sessionRoutes(app: FastifyInstance, deps: AppDeps, settings: LearningSettings): void {
  const { db } = deps;

  app.post("/api/sessions", { preHandler: requireAuth }, async (request, reply) => {
    const userId = userIdOf(request);
    const parsed = z.object({ skillId: z.string().min(1) }).safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "skillId is required");
    const { skillId } = parsed.data;

    const skill = (await db.select({ id: skills.id }).from(skills).where(eq(skills.id, skillId)).limit(1))[0];
    if (!skill) throw new HttpError(404, "Skill not found");
    if (!(await isSkillUnlocked(db, userId, skillId))) throw new HttpError(403, "Skill is locked");

    const rows = (await db.select().from(poolItems)) as PoolItem[];
    const pool = new Map<string, PoolItem[]>();
    for (const r of rows) if (r.skillId !== null) pool.set(r.skillId, [...(pool.get(r.skillId) ?? []), r]);
    if ((pool.get(skillId) ?? []).length === 0) throw new HttpError(409, "Skill has no pool items");

    const order = await db
      .select({ id: skills.id, skillOrder: skills.orderIndex, unitOrder: units.orderIndex })
      .from(skills)
      .innerJoin(units, eq(skills.unitId, units.id));
    const skillOrder = order.sort((a, b) => a.unitOrder - b.unitOrder || a.skillOrder - b.skillOrder).map((r) => r.id);

    const now = new Date();
    const memory = await loadMemory(db, userId, (pool.get(skillId) ?? []).map((i) => i.id));
    const seed = randomBytes(4).readUInt32BE(0);
    const plan = assembleSession({
      skillId,
      pool,
      skillOrder,
      instructions: rows.filter((r) => r.kind === "instruction"),
      memory,
      reviewCandidates: [],
      settings,
      now,
      seed,
    });

    const inserted = await db
      .insert(learningSessions)
      .values({ id: randomUUID(), userId, skillId, kind: "skill", seed, plan, createdAt: now })
      .returning();
    reply.status(201);
    return { session: await sessionView(deps, inserted[0]!) };
  });

  app.get("/api/sessions/:id", { preHandler: requireAuth }, async (request) => {
    const userId = userIdOf(request);
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const row = (
      await db
        .select()
        .from(learningSessions)
        .where(and(eq(learningSessions.id, id), eq(learningSessions.userId, userId)))
        .limit(1)
    )[0];
    if (!row) throw new HttpError(404, "Session not found");
    return { session: await sessionView(deps, row) };
  });

  app.post("/api/sessions/:id/answers", { preHandler: requireAuth }, async (request) => {
    const userId = userIdOf(request);
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const row = await ownSession(id, userId);

    const body = z.object({ index: z.number().int().min(0), answer: z.unknown() }).safeParse(request.body);
    if (!body.success || body.data.index >= row.plan.length) throw new HttpError(400, "Invalid index");
    const { index } = body.data;
    const exercise = row.plan[index]!;
    const parsedAnswer = answerSchema(exercise.type).safeParse(body.data.answer);
    if (!parsedAnswer.success) throw new HttpError(400, "Invalid answer");
    const answer = parsedAnswer.data as Answer;
    if (row.completedAt) throw new HttpError(409, "Session is completed");

    const exerciseId = `${row.id}:${index}`;
    const expected = expectedOf(exercise);
    const replay = async (): Promise<{ correct: boolean; expected: unknown }> => {
      const first = (
        await db
          .select({ correct: answerResults.correct })
          .from(answerResults)
          .where(and(eq(answerResults.sessionId, row.id), eq(answerResults.exerciseId, exerciseId)))
          .limit(1)
      )[0];
      return { correct: first?.correct ?? false, expected };
    };
    if (await recorded(row.id, exerciseId)) return replay();

    const now = new Date();
    let correct = false;
    let itemCorrect: boolean[] | null = null;
    switch (exercise.type) {
      case "multiple_choice":
      case "listen_choose":
        correct = (answer as { choice: string }).choice === exercise.payload.answer;
        break;
      case "word_bank":
        correct = (answer as { tiles: string[] }).tiles.join(" ").trim() === (exercise.payload.answer ?? "").trim();
        break;
      case "match_pairs": {
        const pairs: Pair[] = exercise.payload.pairs ?? [];
        const attempts = (answer as { attempts: Pair[] }).attempts;
        const right = (a: Pair) => pairs.some((p) => p.bs === a.bs && p.en === a.en);
        correct = attempts.every(right);
        const words = await db
          .select({ id: poolItems.id, bs: poolItems.bs })
          .from(poolItems)
          .where(inArray(poolItems.id, exercise.itemIds));
        const bsById = new Map(words.map((w) => [w.id, w.bs]));
        itemCorrect = exercise.itemIds.map((itemId) => {
          const first = attempts.find((a) => a.bs === bsById.get(itemId));
          return first ? right(first) : false;
        });
        break;
      }
      case "speak": {
        const attempt = (
          await db
            .select({ score: pronunciationAttempts.score })
            .from(pronunciationAttempts)
            .where(
              and(
                eq(pronunciationAttempts.userId, userId),
                eq(pronunciationAttempts.exerciseId, exerciseId),
                eq(pronunciationAttempts.targetPhrase, exercise.payload.targetPhrase ?? ""),
                lte(pronunciationAttempts.createdAt, now),
              ),
            )
            .orderBy(desc(pronunciationAttempts.createdAt))
            .limit(1)
        )[0];
        correct = attempt !== undefined && attempt.score >= SPEAK_PASS_SCORE;
        break;
      }
    }

    const scheme = getMemoryScheme(settings);
    const stored = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(answerResults)
        .values({
          id: randomUUID(),
          userId,
          exerciseId,
          sessionId: row.id,
          itemIds: exercise.itemIds,
          itemCorrect,
          correct,
          answer,
          answeredAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: answerResults.id });
      if (inserted.length === 0) return false;
      await recordMemory(tx, userId, exercise.itemIds, itemCorrect, correct, now, scheme);
      return true;
    });
    if (!stored) return replay();
    return { correct, expected };
  });

  app.post("/api/sessions/:id/complete", { preHandler: requireAuth }, async (request) => {
    const userId = userIdOf(request);
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const row = await ownSession(id, userId);

    const recordedRows = await db
      .select({ correct: answerResults.correct })
      .from(answerResults)
      .where(and(eq(answerResults.sessionId, row.id), eq(answerResults.userId, userId)));
    if (recordedRows.length === 0) throw new HttpError(409, "No answers yet");
    if (row.completedAt && row.result) return row.result;

    const now = new Date();
    return db.transaction(async (tx) => {
      const claimed = await tx
        .update(learningSessions)
        .set({ completedAt: now })
        .where(and(eq(learningSessions.id, row.id), isNull(learningSessions.completedAt)))
        .returning({ id: learningSessions.id });
      if (claimed.length === 0) {
        const done = (await tx.select().from(learningSessions).where(eq(learningSessions.id, row.id)).limit(1))[0];
        return done?.result ?? null;
      }

      const grades = await tx
        .select({ correct: answerResults.correct })
        .from(answerResults)
        .where(and(eq(answerResults.sessionId, row.id), eq(answerResults.userId, userId)));
      const correct = grades.filter((g) => g.correct).length;
      const wrong = grades.length - correct;
      const total = row.plan.length;
      const passed = total > 0 && correct / total >= PASS_RATIO;

      const stats = (await tx.select().from(userStats).where(eq(userStats.userId, userId)).limit(1))[0];
      if (!stats) throw new HttpError(404, "User stats not found");
      const regen = applyHeartRegen(stats.hearts, stats.heartsUpdatedAt ?? now, now);
      const finalStats = {
        userId,
        xp: stats.xp + correct * 10,
        streak: computeStreak(stats.lastActive, now, stats.streak),
        hearts: Math.max(0, regen.hearts - wrong),
        heartsUpdatedAt: now,
        lastActive: now,
      };
      await tx.update(userStats).set(finalStats).where(eq(userStats.userId, userId));

      let skillComplete = false;
      let crownLevel = 0;
      let unlockedSkillIds: string[] = [];
      if (row.skillId) {
        const progress = (
          await tx
            .select()
            .from(userSkillProgress)
            .where(and(eq(userSkillProgress.userId, userId), eq(userSkillProgress.skillId, row.skillId)))
            .limit(1)
        )[0];
        crownLevel = progress?.crownLevel ?? 0;
        if (passed && crownLevel > 0) {
          skillComplete = true;
        } else if (passed) {
          skillComplete = await isSkillComplete(tx as unknown as Db, userId, row.skillId);
        }
        if (passed && skillComplete) {
          const awarded = await awardCrown(tx as unknown as Db, userId, row.skillId);
          crownLevel = awarded.crownLevel;
          unlockedSkillIds = awarded.unlockedSkillIds;
        }
      }

      const result = JSON.parse(
        JSON.stringify({ stats: finalStats, passed, correct, wrong, total, skillComplete, crownLevel, unlockedSkillIds }),
      ) as unknown;
      await tx.update(learningSessions).set({ result }).where(eq(learningSessions.id, row.id));
      return result;
    });
  });

  async function ownSession(id: string, userId: string): Promise<SessionRow> {
    const row = (
      await db
        .select()
        .from(learningSessions)
        .where(and(eq(learningSessions.id, id), eq(learningSessions.userId, userId)))
        .limit(1)
    )[0];
    if (!row) throw new HttpError(404, "Session not found");
    return row;
  }

  async function recorded(sessionId: string, exerciseId: string): Promise<boolean> {
    const rows = await db
      .select({ id: answerResults.id })
      .from(answerResults)
      .where(and(eq(answerResults.sessionId, sessionId), eq(answerResults.exerciseId, exerciseId)))
      .limit(1);
    return rows.length > 0;
  }

  /** `completeSessions` passed sessions of the skill (this one included) and every word of it right once. */
  async function isSkillComplete(tx: Db, userId: string, skillId: string): Promise<boolean> {
    const passedBefore = await tx
      .select({ id: learningSessions.id })
      .from(learningSessions)
      .where(
        and(
          eq(learningSessions.userId, userId),
          eq(learningSessions.skillId, skillId),
          sql`${learningSessions.result}->>'passed' = 'true'`,
        ),
      );
    if (passedBefore.length + 1 < settings.completeSessions) return false;

    const words = await tx
      .select({ id: poolItems.id })
      .from(poolItems)
      .where(and(eq(poolItems.skillId, skillId), eq(poolItems.kind, "word")));
    const rightWords = new Set<string>();
    const results = await tx
      .select({ itemIds: answerResults.itemIds, itemCorrect: answerResults.itemCorrect, correct: answerResults.correct })
      .from(answerResults)
      .where(eq(answerResults.userId, userId));
    for (const r of results) {
      r.itemIds.forEach((itemId, i) => {
        if (r.itemCorrect?.[i] ?? r.correct) rightWords.add(itemId);
      });
    }
    return words.every((w) => rightWords.has(w.id));
  }
}
