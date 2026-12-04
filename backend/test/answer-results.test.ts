import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { courses, exercises, lessons, skills, units, userSkillProgress } from "../src/db/schema.js";
import { fakeTranscriber, fakeMinter } from "./helpers.js";

describe("B26 pins", () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;

  beforeEach(async () => {
    dbHandle = await createTestDb();
    app = buildApp({ db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() });
    await app.ready();

    const { db } = dbHandle;
    await db.insert(courses).values({ id: "b26-course", language: "bs", title: "B26 course" });
    await db
      .insert(units)
      .values({ id: "b26-unit", courseId: "b26-course", level: "A1", orderIndex: 0, title: "U", titleEn: "U" });
    await db.insert(skills).values({ id: "b26-skill", unitId: "b26-unit", orderIndex: 0, title: "S", titleEn: "S" });
    await db.insert(lessons).values({ id: "b26-lesson", skillId: "b26-skill", orderIndex: 0, title: "L" });
    for (let i = 0; i < 3; i++) {
      await db.insert(exercises).values({
        id: `b26-lesson-ex-${i}`,
        lessonId: "b26-lesson",
        orderIndex: i,
        type: "multiple_choice",
        payload: { prompt: `prompt ${i}`, answer: "a", choices: ["a", "b"] },
      });
    }
  });

  afterEach(async () => {
    await app.close();
    await dbHandle.close();
  });

  async function registerUser() {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "b26@example.com", password: "password1" },
    });
    return res.json() as { accessToken: string };
  }

  it("pin B03-AC-3: initSchema() is safe to run on a database that already has the tables", async () => {
    await expect(dbHandle.initSchema()).resolves.toBeUndefined();
    await expect(dbHandle.initSchema()).resolves.toBeUndefined();
    const rows = await dbHandle.db.select().from(lessons).where(eq(lessons.id, "b26-lesson"));
    expect(rows).toHaveLength(1);
  });

  it("pin B07-AC-13: an unknown lesson id is answered 404 by GET /api/lessons/:id and by lesson-complete", async () => {
    const { accessToken } = await registerUser();
    const headers = { authorization: `Bearer ${accessToken}` };

    const get = await app.inject({ method: "GET", url: "/api/lessons/b26-no-such-lesson", headers });
    expect(get.statusCode).toBe(404);

    const complete = await app.inject({
      method: "POST",
      url: "/api/progress/lesson-complete",
      headers,
      payload: { lessonId: "b26-no-such-lesson", correctCount: 3, total: 3 },
    });
    expect(complete.statusCode).toBe(404);
  });

  it("pin B07-AC-14: a skill's crown level never exceeds 5", async () => {
    const { accessToken } = await registerUser();
    const headers = { authorization: `Bearer ${accessToken}` };
    for (let i = 0; i < 7; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/progress/lesson-complete",
        headers,
        payload: { lessonId: "b26-lesson", correctCount: 3, total: 3 },
      });
      expect(res.statusCode).toBe(200);
    }
    const rows = await dbHandle.db
      .select()
      .from(userSkillProgress)
      .where(eq(userSkillProgress.skillId, "b26-skill"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.crownLevel).toBe(5);
  });
});
