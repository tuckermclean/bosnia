import { describe, it, expect, afterEach, vi } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { exercises, lessons, skills, units } from "../src/db/schema.js";
import { seedCourse, type RawCourse } from "../scripts/seed-course.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxBin = path.resolve(backendDir, "../node_modules/.bin/tsx");

function makeCourse(opts: { lessonTitle?: string; prompt?: string; s1?: "reviewed" | "unreviewed"; s2?: "reviewed" | "unreviewed" } = {}): RawCourse {
  const mk = (n: string, status: "reviewed" | "unreviewed", order: number) => ({
    id: `b18-s${n}`,
    order,
    title: `Skill ${n}`,
    titleEn: `Skill ${n} en`,
    grammarTip: "tip",
    reviewStatus: status,
    lessons: [
      {
        id: `b18-s${n}-l1`,
        order: 1,
        title: opts.lessonTitle ?? `Lesson ${n}`,
        exercises: [
          { id: `b18-s${n}-l1-e1`, type: "multiple_choice" as const, prompt: opts.prompt ?? `Prompt ${n}a`, answer: "a", choices: ["a", "b"] },
          { id: `b18-s${n}-l1-e2`, type: "multiple_choice" as const, prompt: `Prompt ${n}b`, answer: "b", choices: ["a", "b"] },
        ],
      },
    ],
  });
  return {
    language: "bs",
    units: [
      {
        id: "b18-u1",
        level: "A1",
        order: 1,
        title: "Unit",
        titleEn: "Unit en",
        theme: "t",
        skills: [mk("1", opts.s1 ?? "reviewed", 1), mk("2", opts.s2 ?? "unreviewed", 2)],
      },
    ],
  };
}

const tmpDirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(path.join(os.tmpdir(), "B18-seed-"));
  tmpDirs.push(d);
  return d;
}

let handle: DbHandle | undefined;
const savedContentDir = process.env.CONTENT_DIR;

afterEach(async () => {
  await handle?.close();
  handle = undefined;
  if (savedContentDir === undefined) delete process.env.CONTENT_DIR;
  else process.env.CONTENT_DIR = savedContentDir;
  vi.resetModules();
  for (const d of tmpDirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("pin B06: seed", () => {
  it("pin B06-AC-4: seeding twice upserts by id, updating rows with no error and no duplicates", async () => {
    handle = await createTestDb();
    const { db } = handle;
    await seedCourse(db, makeCourse());
    const second = await seedCourse(db, makeCourse({ lessonTitle: "Changed lesson", prompt: "Changed prompt" }));

    expect(second.exerciseCount).toBe(4);
    expect(await db.select().from(units)).toHaveLength(1);
    expect(await db.select().from(skills)).toHaveLength(2);
    const ls = await db.select().from(lessons);
    expect(ls).toHaveLength(2);
    expect(ls.every((l) => l.title === "Changed lesson")).toBe(true);
    const exs = await db.select().from(exercises);
    expect(exs).toHaveLength(4);
    const e1 = exs.find((e) => e.id === "b18-s1-l1-e1")!;
    expect(e1.payload.prompt).toBe("Changed prompt");
  });

  it("pin B06-AC-5: each exercise takes its skill's review_status", async () => {
    handle = await createTestDb();
    const { db } = handle;
    await seedCourse(db, makeCourse({ s1: "reviewed", s2: "unreviewed" }));
    const s1 = await db.select().from(exercises).where(eq(exercises.id, "b18-s1-l1-e1"));
    const s1b = await db.select().from(exercises).where(eq(exercises.id, "b18-s1-l1-e2"));
    const s2 = await db.select().from(exercises).where(eq(exercises.id, "b18-s2-l1-e1"));
    expect(s1[0]!.reviewStatus).toBe("reviewed");
    expect(s1b[0]!.reviewStatus).toBe("reviewed");
    expect(s2[0]!.reviewStatus).toBe("unreviewed");

    await seedCourse(db, makeCourse({ s1: "unreviewed", s2: "reviewed" }));
    const again1 = await db.select().from(exercises).where(eq(exercises.id, "b18-s1-l1-e1"));
    const again2 = await db.select().from(exercises).where(eq(exercises.id, "b18-s2-l1-e1"));
    expect(again1[0]!.reviewStatus).toBe("unreviewed");
    expect(again2[0]!.reviewStatus).toBe("reviewed");
  });

  async function runCli(contentDir: string): Promise<{ code: number; out: string }> {
    const env: NodeJS.ProcessEnv = { ...process.env, CONTENT_DIR: contentDir };
    delete env.DATABASE_URL;
    delete env.PGLITE_PATH;
    return new Promise((resolve) => {
      execFile(tsxBin, ["scripts/seed-course.ts"], { cwd: backendDir, env, timeout: 25_000 }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
        resolve({ code, out: `${stdout}\n${stderr}` });
      });
    });
  }

  it("pin B06-AC-6: the seed CLI exits 0 with a message when course.json is missing", async () => {
    const dir = await tmp();
    const r = await runCli(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("No course JSON found");
  }, 30_000);

  it("pin B06-AC-6: the seed CLI reads generated/course.json under CONTENT_DIR", async () => {
    const dir = await tmp();
    await mkdir(path.join(dir, "generated"), { recursive: true });
    await writeFile(path.join(dir, "generated/course.json"), JSON.stringify(makeCourse()), "utf8");
    const r = await runCli(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Seeded course");
    expect(r.out).toContain("1 units, 2 skills, 2 lessons, 4 exercises");
  }, 30_000);

  async function autoSeedWith(contentDir: string) {
    process.env.CONTENT_DIR = contentDir;
    vi.resetModules();
    const { maybeAutoSeed } = await import("../src/auto-seed.js");
    handle = await createTestDb();
    const logs: string[] = [];
    const outcome = await maybeAutoSeed(handle.db, (m) => logs.push(m));
    return { outcome, logs };
  }

  it("pin B06-AC-7: maybeAutoSeed returns no-course-json and logs when course.json is missing", async () => {
    const dir = await tmp();
    const { outcome, logs } = await autoSeedWith(dir);
    expect(outcome).toEqual({ seeded: false, reason: "no-course-json" });
    expect(logs.length).toBeGreaterThan(0);
  });

  it("pin B06-AC-7: maybeAutoSeed never throws: a malformed course.json gives reason error and a log", async () => {
    const dir = await tmp();
    await mkdir(path.join(dir, "generated"), { recursive: true });
    await writeFile(path.join(dir, "generated/course.json"), "{ not json", "utf8");
    const { outcome, logs } = await autoSeedWith(dir);
    expect(outcome).toEqual({ seeded: false, reason: "error" });
    expect(logs.length).toBeGreaterThan(0);
  });
});

// ---- B18 slice B: audio URLs built from AUDIO_BASE_URL ----

import type { Db } from "../src/db/client.js";
import type { AudioManifest, SeedCourseResult } from "../scripts/seed-course.js";

type SeedOptions = { audioBaseUrl?: string };
// seedCourse's fourth argument is B18's addition; call through a loose reference so this file typechecks before and after.
const seedWith = seedCourse as unknown as (
  db: Db,
  course: RawCourse,
  manifest: AudioManifest,
  options?: SeedOptions,
) => Promise<SeedCourseResult>;

const BASE = "https://audio.example.test/audio/";
const entry = (url: string) => ({ url, text: "t", voice: "v" });

function audioCourse(hashes: Array<string | undefined>): RawCourse {
  return {
    language: "bs",
    units: [
      {
        id: "b18-au1",
        level: "A1",
        order: 1,
        title: "Unit",
        titleEn: "Unit en",
        theme: "t",
        skills: [
          {
            id: "b18-as1",
            order: 1,
            title: "Skill",
            titleEn: "Skill en",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            lessons: [
              {
                id: "b18-as1-l1",
                order: 1,
                title: "Lesson",
                exercises: hashes.map((h, i) => ({
                  id: `b18-ae${i}`,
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

async function seedAndRead(
  hashes: Array<string | undefined>,
  manifest: AudioManifest,
  options?: SeedOptions,
): Promise<{ urls: Array<string | undefined>; result: SeedCourseResult }> {
  handle = await createTestDb();
  const { db } = handle;
  const result = await (options === undefined ? seedWith(db, audioCourse(hashes), manifest) : seedWith(db, audioCourse(hashes), manifest, options));
  const rows = await db.select().from(exercises);
  const urls = hashes.map((_, i) => rows.find((r) => r.id === `b18-ae${i}`)!.payload.audioUrl);
  return { urls, result };
}

describe("B18-AC-4: base URL", () => {
  it("B18-AC-4: a file-name entry becomes <base>/<hash>.mp3", async () => {
    const { urls } = await seedAndRead(["h1"], { h1: entry("h1.mp3") }, { audioBaseUrl: BASE });
    expect(urls).toEqual(["https://audio.example.test/audio/h1.mp3"]);
  });

  it("B18-AC-4: an audio-out/<hash>.mp3 entry gives the same form", async () => {
    const { urls } = await seedAndRead(["h2"], { h2: entry("audio-out/h2.mp3") }, { audioBaseUrl: BASE });
    expect(urls).toEqual(["https://audio.example.test/audio/h2.mp3"]);
  });

  it("B18-AC-4: several trailing slashes on the base give a single slash", async () => {
    const { urls } = await seedAndRead(
      ["h1", "h2"],
      { h1: entry("h1.mp3"), h2: entry("audio-out/h2.mp3") },
      { audioBaseUrl: "https://audio.example.test/audio///" },
    );
    expect(urls).toEqual(["https://audio.example.test/audio/h1.mp3", "https://audio.example.test/audio/h2.mp3"]);
  });
});

describe("B18-AC-4: no base URL", () => {
  const manifest = { h1: entry("h1.mp3"), h2: entry("audio-out/h2.mp3") };

  it("B18-AC-4: with no options, entries give PLACEHOLDER://<hash>.mp3", async () => {
    const { urls } = await seedAndRead(["h1", "h2"], manifest);
    expect(urls).toEqual(["PLACEHOLDER://h1.mp3", "PLACEHOLDER://h2.mp3"]);
  });

  it("B18-AC-4: with options but no audioBaseUrl, entries give PLACEHOLDER://<hash>.mp3", async () => {
    const { urls } = await seedAndRead(["h1", "h2"], manifest, {});
    expect(urls).toEqual(["PLACEHOLDER://h1.mp3", "PLACEHOLDER://h2.mp3"]);
  });

  it("B18-AC-4: with an empty audioBaseUrl, entries give PLACEHOLDER://<hash>.mp3", async () => {
    const { urls } = await seedAndRead(["h1", "h2"], manifest, { audioBaseUrl: "" });
    expect(urls).toEqual(["PLACEHOLDER://h1.mp3", "PLACEHOLDER://h2.mp3"]);
  });
});

describe("B18-AC-5: placeholders and absolute URLs", () => {
  const manifest = {
    p: entry("PLACEHOLDER://p.mp3"),
    s: entry("https://cdn.example.test/x/s.mp3"),
    t: entry("http://cdn.example.test/x/t.mp3"),
  };
  const expected = ["PLACEHOLDER://p.mp3", "https://cdn.example.test/x/s.mp3", "http://cdn.example.test/x/t.mp3"];

  it("B18-AC-5: placeholder and absolute entries keep their URL without a base", async () => {
    const { urls } = await seedAndRead(["p", "s", "t"], manifest);
    expect(urls).toEqual(expected);
  });

  it("B18-AC-5: placeholder and absolute entries keep their URL with a base", async () => {
    const { urls } = await seedAndRead(["p", "s", "t"], manifest, { audioBaseUrl: BASE });
    expect(urls).toEqual(expected);
  });
});

describe("B18-AC-5: counts", () => {
  it("B18-AC-5: hits and misses are counted as before; a missing entry has no audioUrl; no audioHash counts as neither", async () => {
    const { urls, result } = await seedAndRead(
      ["h1", "missing", undefined, "p"],
      { h1: entry("h1.mp3"), p: entry("PLACEHOLDER://p.mp3") },
      { audioBaseUrl: BASE },
    );
    expect(result.audioHits).toBe(2);
    expect(result.audioMisses).toBe(1);
    expect(result.exerciseCount).toBe(4);
    expect(urls[1]).toBeUndefined();
    expect(urls[2]).toBeUndefined();
    expect(urls[3]).toBe("PLACEHOLDER://p.mp3");
  });

  it("B18-AC-5: counts are the same without a base", async () => {
    const { result } = await seedAndRead(["h1", "missing", undefined], { h1: entry("h1.mp3") });
    expect(result.audioHits).toBe(1);
    expect(result.audioMisses).toBe(1);
  });
});

describe("B18-AC-6: environment", () => {
  const savedBase = process.env.AUDIO_BASE_URL;
  afterEach(() => {
    if (savedBase === undefined) delete process.env.AUDIO_BASE_URL;
    else process.env.AUDIO_BASE_URL = savedBase;
  });

  async function autoSeedAudio(baseUrl: string | undefined): Promise<string | undefined> {
    const dir = await tmp();
    await mkdir(path.join(dir, "generated"), { recursive: true });
    await mkdir(path.join(dir, "audio-out"), { recursive: true });
    await writeFile(path.join(dir, "generated/course.json"), JSON.stringify(audioCourse(["h1"])), "utf8");
    await writeFile(path.join(dir, "audio-out/manifest.json"), JSON.stringify({ h1: entry("h1.mp3") }), "utf8");
    process.env.CONTENT_DIR = dir;
    if (baseUrl === undefined) delete process.env.AUDIO_BASE_URL;
    else process.env.AUDIO_BASE_URL = baseUrl;
    vi.resetModules();
    const { maybeAutoSeed } = await import("../src/auto-seed.js");
    handle = await createTestDb();
    const outcome = await maybeAutoSeed(handle.db, () => {});
    expect(outcome.seeded).toBe(true);
    const rows = await handle.db.select().from(exercises);
    return rows.find((r) => r.id === "b18-ae0")!.payload.audioUrl;
  }

  it("B18-AC-6: maybeAutoSeed builds the URL from AUDIO_BASE_URL when set", async () => {
    expect(await autoSeedAudio("https://audio.example.test/audio/")).toBe("https://audio.example.test/audio/h1.mp3");
  });

  it("B18-AC-6: maybeAutoSeed keeps the placeholder when AUDIO_BASE_URL is unset", async () => {
    expect(await autoSeedAudio(undefined)).toBe("PLACEHOLDER://h1.mp3");
  });
});
