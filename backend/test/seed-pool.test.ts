import { describe, it, expect, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { courses } from "../src/db/schema.js";

let handle: DbHandle | undefined;

afterEach(async () => {
  await handle?.close();
  handle = undefined;
});

describe("pin B03-AC-3: initSchema is safe to run on a database that already has the tables", () => {
  it("pin B03-AC-3: a second initSchema resolves and keeps an existing row", async () => {
    handle = await createTestDb();
    const { db } = handle;
    await db.insert(courses).values({ id: "b27-pin-c1", language: "bs", title: "Course" });

    await expect(handle.initSchema()).resolves.toBeUndefined();

    const rows = await db.select().from(courses).where(eq(courses.id, "b27-pin-c1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Course");
  });
});
