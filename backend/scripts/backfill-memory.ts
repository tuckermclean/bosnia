#!/usr/bin/env tsx
/**
 * Rebuild learner_items from answer_results, by hand. Per user, the user's rows are
 * deleted and every answer replayed in order (answered_at, then id). Nothing calls
 * this at boot or at seed. Run with: npm run backfill-memory -w @bosanski/backend
 */
import { createDbHandle } from "../src/db/client.js";
import { backfillMemory } from "../src/services/memory.js";

async function main(): Promise<void> {
  const { db, initSchema, close } = createDbHandle();
  try {
    await initSchema();
    const { users, rows } = await backfillMemory(db);
    console.log(`[backfill-memory] Rebuilt ${rows} rows for ${users} users.`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error("[backfill-memory] Failed:", err);
  process.exit(1);
});
