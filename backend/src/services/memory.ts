import { and, asc, eq, inArray } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.js";
import type * as schema from "../db/schema.js";
import { answerResults, learnerItems, poolItems } from "../db/schema.js";
import { loadLearningSettings, type LearningSettings } from "../learning-settings.js";

const DAY_MS = 86_400_000;
const RECENT_KEEP = 5;

/** What the memory keeps about one learner and one pool item. */
export interface ItemState {
  strength: number;
  lastSeen: Date;
  nextDue: Date;
  /** UTC date (YYYY-MM-DD) of the last promotion, or null. */
  lastPromoted: string | null;
  /** The last five results, oldest first: "1" right, "0" wrong. */
  recent: string;
}

export interface MemoryScheme {
  initial(): ItemState;
  update(state: ItemState, correct: boolean, at: Date): ItemState;
  isDue(state: ItemState, now: Date): boolean;
  isWeak(state: ItemState): boolean;
}

export function leitnerScheme(intervalsDays: number[]): MemoryScheme {
  return {
    initial: () => ({
      strength: 1,
      lastSeen: new Date(0),
      nextDue: new Date(0),
      lastPromoted: null,
      recent: "",
    }),
    update(state, correct, at) {
      const today = at.toISOString().slice(0, 10);
      let strength = 1;
      let lastPromoted = state.lastPromoted;
      if (correct) {
        strength = state.strength;
        if (state.lastPromoted !== today) {
          strength = Math.min(5, state.strength + 1);
          lastPromoted = today;
        }
      }
      const recent = (state.recent + (correct ? "1" : "0")).slice(-RECENT_KEEP);
      const nextDue = new Date(at.getTime() + intervalsDays[strength - 1]! * DAY_MS);
      return { strength, lastSeen: at, nextDue, lastPromoted, recent };
    },
    isDue: (state, now) => state.nextDue.getTime() <= now.getTime(),
    isWeak: (state) => state.strength <= 2 || (state.recent.match(/0/g)?.length ?? 0) >= 2,
  };
}

export function getMemoryScheme(settings: LearningSettings): MemoryScheme {
  switch (settings.memoryScheme) {
    case "leitner":
      return leitnerScheme(settings.leitnerIntervalsDays);
  }
}

/** A transaction, or the handle itself. */
type Tx = Pick<PgDatabase<any, typeof schema>, "select" | "insert">;

/** Existing pool item ids among `ids`. */
async function knownItems(tx: Tx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx.select({ id: poolItems.id }).from(poolItems).where(inArray(poolItems.id, ids));
  return new Set(rows.map((r) => r.id));
}

function fromRow(r: typeof learnerItems.$inferSelect): ItemState {
  return {
    strength: r.strength,
    lastSeen: r.lastSeen,
    nextDue: r.nextDue,
    lastPromoted: r.lastPromoted,
    recent: r.recent,
  };
}

function toRow(userId: string, itemId: string, s: ItemState): typeof learnerItems.$inferInsert {
  return { userId, itemId, ...s };
}

/** Apply one answer to the memory of each of its items that has a pool row. */
export async function recordMemory(
  tx: Tx,
  userId: string,
  itemIds: string[],
  itemCorrect: boolean[] | null | undefined,
  correct: boolean,
  at: Date,
  scheme: MemoryScheme = getMemoryScheme(loadLearningSettings(process.env)),
): Promise<void> {
  const known = await knownItems(tx, itemIds);
  for (let i = 0; i < itemIds.length; i++) {
    const itemId = itemIds[i]!;
    if (!known.has(itemId)) continue;
    const rows = await tx
      .select()
      .from(learnerItems)
      .where(and(eq(learnerItems.userId, userId), eq(learnerItems.itemId, itemId)))
      .limit(1);
    const prev = rows[0] ? fromRow(rows[0]) : scheme.initial();
    const next = scheme.update(prev, itemCorrect?.[i] ?? correct, at);
    const row = toRow(userId, itemId, next);
    await tx
      .insert(learnerItems)
      .values(row)
      .onConflictDoUpdate({ target: [learnerItems.userId, learnerItems.itemId], set: next });
  }
}

/** Rebuild every user's memory from answer_results. Run by hand. */
export async function backfillMemory(
  db: Db,
  scheme: MemoryScheme = getMemoryScheme(loadLearningSettings(process.env)),
): Promise<{ users: number; rows: number }> {
  const answers = await db.select().from(answerResults).orderBy(asc(answerResults.answeredAt), asc(answerResults.id));
  const byUser = new Map<string, typeof answers>();
  for (const a of answers) {
    const list = byUser.get(a.userId) ?? [];
    list.push(a);
    byUser.set(a.userId, list);
  }
  const known = await knownItems(db, [...new Set(answers.flatMap((a) => a.itemIds))]);
  let rows = 0;
  for (const [userId, list] of byUser) {
    const states = new Map<string, ItemState>();
    for (const a of list) {
      a.itemIds.forEach((itemId, i) => {
        if (!known.has(itemId)) return;
        const prev = states.get(itemId) ?? scheme.initial();
        states.set(itemId, scheme.update(prev, a.itemCorrect?.[i] ?? a.correct, a.answeredAt ?? new Date()));
      });
    }
    await db.transaction(async (tx) => {
      await tx.delete(learnerItems).where(eq(learnerItems.userId, userId));
      for (const [itemId, s] of states) await tx.insert(learnerItems).values(toRow(userId, itemId, s));
    });
    rows += states.size;
  }
  return { users: byUser.size, rows };
}

/** The memory of `userId` for the given items; no entry for an unseen item or one without a pool row. */
export async function loadMemory(db: Db, userId: string, itemIds: string[]): Promise<Map<string, ItemState>> {
  const out = new Map<string, ItemState>();
  if (itemIds.length === 0) return out;
  const rows = await db
    .select({ item: learnerItems })
    .from(learnerItems)
    .innerJoin(poolItems, eq(poolItems.id, learnerItems.itemId))
    .where(and(eq(learnerItems.userId, userId), inArray(learnerItems.itemId, itemIds)));
  for (const { item } of rows) out.set(item.itemId, fromRow(item));
  return out;
}
