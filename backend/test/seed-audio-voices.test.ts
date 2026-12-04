import { describe, it, expect, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { courses, exercises, lessons, skills, units } from "../src/db/schema.js";
import { seedCourse, type AudioManifest, type RawCourse } from "../scripts/seed-course.js";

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
    if (!skill || !exercise) throw new Error("pin B03-AC-5: rows not found");
    expect(skill.reviewStatus).toBe("unreviewed");
    expect(exercise.reviewStatus).toBe("unreviewed");
  });
});

// Later B22 cases are appended below.

// ---- B22: audio lists per voice ----

const VESNA = "bs-BA-VesnaNeural";
const GORAN = "bs-BA-GoranNeural";
const B22_BASE = "https://audio.example.test/audio";
const mEntry = (url: string, text: string, voice: string) => ({ url, text, voice });

type B22Audio = { voice: string; url: string }[];
type B22Payload = { audio?: B22Audio; audioUrl?: string };

function b22Course(hashes: Array<string | undefined>): RawCourse {
  return {
    language: "bs",
    units: [
      {
        id: "b22-u1",
        level: "A1",
        order: 1,
        title: "Unit",
        titleEn: "Unit en",
        theme: "t",
        skills: [
          {
            id: "b22-s1",
            order: 1,
            title: "Skill",
            titleEn: "Skill en",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            lessons: [
              {
                id: "b22-s1-l1",
                order: 1,
                title: "Lesson",
                exercises: hashes.map((h, i) => ({
                  id: `b22-e${i}`,
                  type: "listen_choose" as const,
                  prompt: `P${i}`,
                  answer: "a",
                  choices: ["a", "b"],
                  ...(h ? { audioHash: h } : {}),
                })),
              },
            ],
          },
        ],
      },
    ],
  };
}

async function b22Seed(hashes: Array<string | undefined>, manifest: AudioManifest, audioBaseUrl?: string) {
  handle = await createTestDb();
  const { db } = handle;
  const result = await seedCourse(db, b22Course(hashes), manifest, audioBaseUrl === undefined ? undefined : { audioBaseUrl });
  const rows = await db.select().from(exercises);
  const payloads = hashes.map((_, i) => rows.find((r) => r.id === `b22-e${i}`)!.payload as unknown as B22Payload);
  return { payloads, result };
}

describe("B22 seed audio lists", () => {
  it("B22-AC-1 B22-AC-2 two voices: audio lists the Vesna then the Goran entry, audioUrl is the first url", async () => {
    const { payloads } = await b22Seed(
      ["hv"],
      { hv: mEntry("hv.mp3", "Dobar dan", VESNA), hg: mEntry("hg.mp3", "Dobar dan", GORAN) },
      B22_BASE,
    );
    if (!payloads[0]) throw new Error("missing payload");
    if (!payloads[0]?.audio?.[0]) throw new Error("missing audio entry");
    expect(payloads[0].audio).toEqual([
      { voice: VESNA, url: `${B22_BASE}/hv.mp3` },
      { voice: GORAN, url: `${B22_BASE}/hg.mp3` },
    ]);
    expect(payloads[0].audioUrl).toBe(payloads[0].audio![0].url);
    expect(payloads[0].audioUrl).toBe(`${B22_BASE}/hv.mp3`);
  });

  it("B22-AC-1 B22-AC-2 stamped voice first: an audioHash that is the Goran entry lists Goran first and audioUrl is from it", async () => {
    const { payloads } = await b22Seed(
      ["hg"],
      { hv: mEntry("hv.mp3", "Dobar dan", VESNA), hg: mEntry("hg.mp3", "Dobar dan", GORAN) },
      B22_BASE,
    );
    if (!payloads[0]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([
      { voice: GORAN, url: `${B22_BASE}/hg.mp3` },
      { voice: VESNA, url: `${B22_BASE}/hv.mp3` },
    ]);
    expect(payloads[0].audioUrl).toBe(`${B22_BASE}/hg.mp3`);
  });

  it("B22-AC-1 the rest is ordered by voice id after the stamped entry", async () => {
    const ALMA = "bs-BA-AlmaNeural";
    const { payloads } = await b22Seed(
      ["hg"],
      {
        hz: mEntry("hz.mp3", "Dobar dan", "bs-BA-ZedNeural"),
        hv: mEntry("hv.mp3", "Dobar dan", VESNA),
        hg: mEntry("hg.mp3", "Dobar dan", GORAN),
        ha: mEntry("ha.mp3", "Dobar dan", ALMA),
      },
      B22_BASE,
    );
    if (!payloads[0]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([
      { voice: GORAN, url: `${B22_BASE}/hg.mp3` },
      { voice: ALMA, url: `${B22_BASE}/ha.mp3` },
      { voice: VESNA, url: `${B22_BASE}/hv.mp3` },
      { voice: "bs-BA-ZedNeural", url: `${B22_BASE}/hz.mp3` },
    ]);
  });

  it("B22-AC-2 one voice: a text with one entry gets a one-item list and the audioUrl B18 gives it", async () => {
    const { payloads } = await b22Seed(["hv"], { hv: mEntry("audio-out/hv.mp3", "Dobar dan", VESNA) }, B22_BASE);
    if (!payloads[0]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([{ voice: VESNA, url: `${B22_BASE}/hv.mp3` }]);
    expect(payloads[0].audioUrl).toBe(`${B22_BASE}/hv.mp3`);
  });

  it("B22-AC-3 placeholders with a base: a PLACEHOLDER:// Goran entry keeps its URL in the list", async () => {
    const { payloads } = await b22Seed(
      ["hv"],
      { hv: mEntry("hv.mp3", "Dobar dan", VESNA), hg: mEntry("PLACEHOLDER://hg.mp3", "Dobar dan", GORAN) },
      B22_BASE,
    );
    if (!payloads[0]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([
      { voice: VESNA, url: `${B22_BASE}/hv.mp3` },
      { voice: GORAN, url: "PLACEHOLDER://hg.mp3" },
    ]);
    expect(payloads[0].audioUrl).toBe(`${B22_BASE}/hv.mp3`);
  });

  it("B22-AC-3 placeholders without a base: the placeholder is kept and the file-name entries are placeholders too", async () => {
    const manifest = {
      hv: mEntry("hv.mp3", "Dobar dan", VESNA),
      hg: mEntry("PLACEHOLDER://hg.mp3", "Dobar dan", GORAN),
    };
    const { payloads } = await b22Seed(["hv"], manifest);
    if (!payloads[0]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([
      { voice: VESNA, url: "PLACEHOLDER://hv.mp3" },
      { voice: GORAN, url: "PLACEHOLDER://hg.mp3" },
    ]);
    expect(payloads[0].audioUrl).toBe("PLACEHOLDER://hv.mp3");

    await handle?.close();
    const second = await b22Seed(["hg"], { ...manifest, hg: mEntry("hg.mp3", "Dobar dan", GORAN) });
    if (!second.payloads[0]) throw new Error("missing payload");
    expect(second.payloads[0].audio).toEqual([
      { voice: GORAN, url: "PLACEHOLDER://hg.mp3" },
      { voice: VESNA, url: "PLACEHOLDER://hv.mp3" },
    ]);
  });

  it("B22-AC-4 misses and counts: no audioHash or an unknown audioHash gets no audio and no audioUrl; counts are one per audioHash", async () => {
    const { payloads, result } = await b22Seed(
      ["hv", "missing", undefined, "hq"],
      {
        hv: mEntry("hv.mp3", "Dobar dan", VESNA),
        hg: mEntry("hg.mp3", "Dobar dan", GORAN),
        hq: mEntry("hq.mp3", "Hvala", VESNA),
      },
      B22_BASE,
    );
    if (!payloads[0] || !payloads[1] || !payloads[2] || !payloads[3]) throw new Error("missing payload");
    expect(payloads[0].audio).toHaveLength(2);
    expect(payloads[1].audio).toBeUndefined();
    expect(payloads[1].audioUrl).toBeUndefined();
    expect(payloads[1]).not.toHaveProperty("audio");
    expect(payloads[2].audio).toBeUndefined();
    expect(payloads[2].audioUrl).toBeUndefined();
    expect(payloads[2]).not.toHaveProperty("audio");
    expect(payloads[3].audio).toEqual([{ voice: VESNA, url: `${B22_BASE}/hq.mp3` }]);
    expect(result.audioHits).toBe(2);
    expect(result.audioMisses).toBe(1);
    expect(result.exerciseCount).toBe(4);
  });

  it("B22-AC-4 other texts stay apart: another text's entries, in either voice, are in no other exercise's list", async () => {
    const { payloads } = await b22Seed(
      ["hv1", "hg2", "hv3"],
      {
        hv1: mEntry("hv1.mp3", "Dobar dan", VESNA),
        hg1: mEntry("hg1.mp3", "Dobar dan", GORAN),
        hv2: mEntry("hv2.mp3", "Hvala", VESNA),
        hg2: mEntry("hg2.mp3", "Hvala", GORAN),
        hv3: mEntry("hv3.mp3", "Molim", VESNA),
        hg3: mEntry("hg3.mp3", "Molim", GORAN),
      },
      B22_BASE,
    );
    if (!payloads[0] || !payloads[1] || !payloads[2]) throw new Error("missing payload");
    expect(payloads[0].audio).toEqual([
      { voice: VESNA, url: `${B22_BASE}/hv1.mp3` },
      { voice: GORAN, url: `${B22_BASE}/hg1.mp3` },
    ]);
    expect(payloads[1].audio).toEqual([
      { voice: GORAN, url: `${B22_BASE}/hg2.mp3` },
      { voice: VESNA, url: `${B22_BASE}/hv2.mp3` },
    ]);
    expect(payloads[2].audio).toEqual([
      { voice: VESNA, url: `${B22_BASE}/hv3.mp3` },
      { voice: GORAN, url: `${B22_BASE}/hg3.mp3` },
    ]);
  });
});
