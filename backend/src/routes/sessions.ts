import type { FastifyInstance } from "fastify";
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import type { LearningSettings } from "../learning-settings.js";
import { answerResults, learningSessions, poolItems, skills, units } from "../db/schema.js";
import { HttpError, requireAuth, userIdOf } from "../http.js";
import { assembleSession } from "../services/assembler.js";
import type { PoolItem } from "../services/exercise-templates.js";
import { loadMemory } from "../services/memory.js";
import { isSkillUnlocked } from "../services/progression.js";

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

/** The session routes: create and read (answers and complete follow). */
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
}
