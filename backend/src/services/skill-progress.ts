import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import type { LearningSettings } from "../learning-settings.js";
import { answerResults, learningSessions, poolItems } from "../db/schema.js";

export type SkillProgress = {
  wordsLearned: number;
  wordsTotal: number;
  sessionsPassed: number;
  sessionsRequired: number;
};

/** A learner's progress toward completing a skill: words answered right once, sessions passed. */
export async function skillProgress(
  db: Db,
  userId: string,
  skillId: string,
  settings: LearningSettings,
): Promise<SkillProgress> {
  const words = await db
    .select({ id: poolItems.id })
    .from(poolItems)
    .where(and(eq(poolItems.skillId, skillId), eq(poolItems.kind, "word")));
  const wordIds = new Set(words.map((w) => w.id));

  const learned = new Set<string>();
  if (wordIds.size > 0) {
    const results = await db
      .select({ itemIds: answerResults.itemIds, itemCorrect: answerResults.itemCorrect, correct: answerResults.correct })
      .from(answerResults)
      .where(eq(answerResults.userId, userId));
    for (const r of results) {
      r.itemIds.forEach((itemId, i) => {
        if (wordIds.has(itemId) && (r.itemCorrect?.[i] ?? r.correct)) learned.add(itemId);
      });
    }
  }

  const passed = await db
    .select({ id: learningSessions.id })
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.userId, userId),
        eq(learningSessions.skillId, skillId),
        sql`${learningSessions.result}->>'passed' = 'true'`,
      ),
    );

  return {
    wordsLearned: learned.size,
    wordsTotal: wordIds.size,
    sessionsPassed: passed.length,
    sessionsRequired: settings.completeSessions,
  };
}

/** The rule of B31: enough sessions passed and every word of the skill answered right once. */
export function isSkillComplete(p: SkillProgress): boolean {
  return p.sessionsPassed >= p.sessionsRequired && p.wordsLearned === p.wordsTotal;
}
