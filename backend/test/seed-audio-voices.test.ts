import { describe, it, expect, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { courses, exercises, lessons, skills, units } from "../src/db/schema.js";

let handle: DbHandle | undefined;

afterEach(async () => {
  await handle?.close();
  handle = undefined;
});

describe("pin B03-AC-5: skills and exercises default to review_status unreviewed", () => {
  it("pin B03-AC-5: a skill and an exercise inserted without reviewStatus read back unreviewed", async () => {
    handle = await createTestDb();
    const { db } = handle;
    await db.insert(courses).values({ id: "b22-pin-c1", language: "bs", title: "Course" });
    await db.insert(units).values({
      id: "b22-pin-u1",
      courseId: "b22-pin-c1",
      level: "A1",
      orderIndex: 1,
      title: "Unit",
      titleEn: "Unit en",
    });
    await db.insert(skills).values({
      id: "b22-pin-s1",
      unitId: "b22-pin-u1",
      orderIndex: 1,
      title: "Skill",
      titleEn: "Skill en",
    });
    await db.insert(lessons).values({ id: "b22-pin-l1", skillId: "b22-pin-s1", orderIndex: 1, title: "Lesson" });
    await db.insert(exercises).values({
      id: "b22-pin-e1",
      lessonId: "b22-pin-l1",
      orderIndex: 1,
      type: "multiple_choice",
      payload: { prompt: "P", answer: "a", choices: ["a", "b"] } as never,
    });

    const [skill] = await db.select().from(skills).where(eq(skills.id, "b22-pin-s1"));
    const [exercise] = await db.select().from(exercises).where(eq(exercises.id, "b22-pin-e1"));
    expect(skill.reviewStatus).toBe("unreviewed");
    expect(exercise.reviewStatus).toBe("unreviewed");
  });
});

// Later B22 cases are appended below.
