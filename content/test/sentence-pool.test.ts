import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MockProvider } from "../src/llm.js";
import { parseCsv, toCsvRow } from "../src/csv.js";
import {
  AudioManifestSchema,
  BlueprintSchema,
  CourseSchema,
  type Blueprint,
  type Course,
  type Skill,
} from "../src/schema.js";
import { validateCourse } from "../src/validate.js";

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSX = path.resolve(CONTENT_DIR, "..", "node_modules", ".bin", "tsx");

// ── Self-contained fixtures ──────────────────────────────────────────────────

function makeSkill(id: string, order: number, words: [string, string], title = "Naslov"): Skill {
  const [w1, w2] = words;
  return {
    id,
    order,
    title,
    titleEn: "Title",
    grammarTip: "Tip with č ć đ š ž dž lj nj.",
    reviewStatus: "unreviewed",
    vocab: [
      { bs: w1, en: `en-${w1}` },
      { bs: w2, en: `en-${w2}` },
    ],
    lessons: [
      {
        id: `${id}-l1`,
        order: 1,
        title: "Lekcija",
        exercises: [
          {
            id: `${id}-l1-e1`,
            type: "multiple_choice",
            prompt: "Odaberi",
            answer: w1,
            choices: [w1, w2, "nešto"],
          },
          {
            id: `${id}-l1-e2`,
            type: "word_bank",
            prompt: "Sastavi",
            answer: `${w1} ${w2}`,
            choices: [w1, w2, "tamo"],
          },
          {
            id: `${id}-l1-e3`,
            type: "match_pairs",
            prompt: "Spoji",
            pairs: [
              { bs: w1, en: `en-${w1}` },
              { bs: w2, en: `en-${w2}` },
            ],
          },
          {
            id: `${id}-l1-e4`,
            type: "listen_choose",
            prompt: "Slušaj",
            answer: "hello",
            choices: ["hello", "bye", "yes"],
            targetPhrase: w1,
          },
          { id: `${id}-l1-e5`, type: "speak", prompt: "Reci", targetPhrase: "dobar dan" },
        ],
      },
    ],
  };
}

function makeCourse(): Course {
  return {
    language: "bs",
    units: [
      {
        id: "a1-u1",
        level: "A1",
        order: 1,
        title: "Jedan",
        titleEn: "One",
        theme: "Theme one.",
        skills: [
          makeSkill("a1-u1-s1", 1, ["hvala", "molim"]),
          makeSkill("a1-u1-s2", 2, ["kuća", "grad"]),
        ],
      },
      {
        id: "a1-u2",
        level: "A1",
        order: 2,
        title: "Dva",
        titleEn: "Two",
        theme: "Theme two.",
        skills: [makeSkill("a1-u2-s1", 1, ["voda", "kruh"])],
      },
    ],
  };
}

function blueprintOf(course: Course): Blueprint {
  return {
    language: "bs",
    levels: ["A1"],
    units: course.units.map((u) => ({
      id: u.id,
      level: u.level,
      order: u.order,
      title: u.title,
      titleEn: u.titleEn,
      theme: u.theme,
      skills: u.skills.map((s) => ({
        id: s.id,
        order: s.order,
        title: s.title,
        titleEn: s.titleEn,
        grammarFocus: "focus",
        targetVocabCount: 2,
      })),
    })),
  };
}

function writeJson(file: string, value: unknown): Promise<void> {
  return writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
}

async function writeSkillFiles(root: string, course: Course): Promise<void> {
  await mkdir(path.join(root, "generated", "skills"), { recursive: true });
  for (const u of course.units) {
    for (const s of u.skills) await writeJson(path.join(root, "generated", "skills", `${s.id}.json`), s);
  }
}

function runTsx(script: string, args: string[], root: string) {
  return spawnSync(TSX, [path.join(CONTENT_DIR, "src", script), ...args], {
    cwd: CONTENT_DIR,
    env: { ...process.env, CONTENT_DATA_ROOT: root },
    encoding: "utf-8",
    timeout: 60_000,
  });
}

describe("pins", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "content-pins-"));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = root;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.CONTENT_DATA_ROOT;
    await rm(root, { recursive: true, force: true });
  });

  // ── C02 ────────────────────────────────────────────────────────────────────

  it("pin C02-AC-7: BlueprintSchema requires language bs, a level, a unit, a skill per unit and a positive integer targetVocabCount", () => {
    const good = blueprintOf(makeCourse());
    expect(BlueprintSchema.safeParse(good).success).toBe(true);

    const bad = (mutate: (b: Blueprint) => void) => {
      const b = structuredClone(good);
      mutate(b);
      return BlueprintSchema.safeParse(b).success;
    };
    expect(bad((b) => ((b as { language: string }).language = "en"))).toBe(false);
    expect(bad((b) => ((b as { language?: string }).language = undefined))).toBe(false);
    expect(bad((b) => (b.levels = []))).toBe(false);
    expect(bad((b) => (b.units = []))).toBe(false);
    expect(bad((b) => (b.units[0]!.skills = []))).toBe(false);
    expect(bad((b) => (b.units[0]!.skills[0]!.targetVocabCount = 0))).toBe(false);
    expect(bad((b) => (b.units[0]!.skills[0]!.targetVocabCount = -3))).toBe(false);
    expect(bad((b) => (b.units[0]!.skills[0]!.targetVocabCount = 1.5))).toBe(false);
    expect(
      bad((b) => delete (b.units[0]!.skills[0] as { targetVocabCount?: number }).targetVocabCount),
    ).toBe(false);
    expect(bad((b) => (b.units[0]!.skills[0]!.targetVocabCount = 1))).toBe(true);
  });

  it("pin C02-AC-9: AudioManifestSchema is a record of hash to {url, text, voice}, each non-empty", () => {
    const entry = { url: "audio/ab.mp3", text: "zdravo", voice: "bs-BA-Vesna" };
    const parsed = AudioManifestSchema.parse({ abc123: entry, def456: { ...entry, text: "hvala" } });
    expect(parsed.abc123).toEqual(entry);
    expect(parsed.def456!.text).toBe("hvala");
    expect(AudioManifestSchema.safeParse({}).success).toBe(true);

    for (const key of ["url", "text", "voice"] as const) {
      const empty = { ...entry, [key]: "" };
      expect(AudioManifestSchema.safeParse({ abc123: empty }).success, `empty ${key}`).toBe(false);
      const missing: Record<string, string> = { ...entry };
      delete missing[key];
      expect(AudioManifestSchema.safeParse({ abc123: missing }).success, `missing ${key}`).toBe(false);
    }
    expect(AudioManifestSchema.safeParse({ abc123: "audio/ab.mp3" }).success).toBe(false);
    expect(AudioManifestSchema.safeParse([entry]).success).toBe(false);
  });

  it("pin C02-AC-10: with CONTENT_DATA_ROOT set before import, REVIEW_EXPORT_DIR lies under that folder", async () => {
    const paths = await import("../src/paths.js");
    const rel = path.relative(root, paths.REVIEW_EXPORT_DIR);
    expect(rel.startsWith("..")).toBe(false);
    expect(path.isAbsolute(rel)).toBe(false);
    expect(rel).not.toBe("");
    expect(paths.REVIEW_EXPORT_DIR).toBe(path.join(root, "review-export"));
  });

  // ── C04 ────────────────────────────────────────────────────────────────────

  it("pin C04-AC-6: assembleCourse writes generated/course.json from the blueprint's units and skills in order", async () => {
    const course = makeCourse();
    const bp = blueprintOf(course);
    // Shuffle the blueprint so that only sorting by `order` yields the right order.
    bp.units.reverse();
    for (const u of bp.units) u.skills.reverse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), bp);

    const { assembleCourse } = await import("../src/generate.js");
    const { COURSE_PATH } = await import("../src/paths.js");
    const result = await assembleCourse();

    expect(result.language).toBe("bs");
    expect(result.units.map((u) => u.id)).toEqual(["a1-u1", "a1-u2"]);
    expect(result.units[0]!.skills.map((s) => s.id)).toEqual(["a1-u1-s1", "a1-u1-s2"]);
    expect(result.units[0]!.title).toBe("Jedan");
    const onDisk = JSON.parse(await readFile(COURSE_PATH, "utf-8"));
    expect(COURSE_PATH).toBe(path.join(root, "generated", "course.json"));
    expect(onDisk).toEqual(course);
  });

  it("pin C04-AC-6: assembleCourse throws when there is no blueprint", async () => {
    await mkdir(path.join(root, "generated"), { recursive: true });
    const { assembleCourse } = await import("../src/generate.js");
    await expect(assembleCourse()).rejects.toThrow(/blueprint/i);
    expect(existsSync(path.join(root, "generated", "course.json"))).toBe(false);
  });

  it("pin C04-AC-6: assembleCourse names the skill whose file is missing", async () => {
    const course = makeCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    await rm(path.join(root, "generated", "skills", "a1-u1-s2.json"));

    const { assembleCourse } = await import("../src/generate.js");
    const err = await assembleCourse().then(
      () => undefined,
      (e: Error) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain("a1-u1-s2");
    expect(err!.message).not.toContain("a1-u1-s1");
  });

  function makeRouter(title: string) {
    const bp = blueprintOf(makeCourse());
    const bySkill = new Map(makeCourse().units.flatMap((u) => u.skills.map((s) => [s.id, s])));
    return new MockProvider((prompt) => {
      if (prompt.includes("Design a CEFR-aligned course skeleton")) return JSON.stringify(bp);
      const id = prompt.match(/"id": "([a-z0-9-]+)"/)![1]!;
      return JSON.stringify({ ...bySkill.get(id)!, title });
    });
  }

  it("pin C04-AC-7: runGenerate generates only the skills without a file, then assembles the course", async () => {
    const course = makeCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    // Cached files carry the title "Cached"; remove one skill and one unit's skill.
    for (const s of course.units.flatMap((u) => u.skills)) {
      await writeJson(path.join(root, "generated", "skills", `${s.id}.json`), { ...s, title: "Cached" });
    }
    await rm(path.join(root, "generated", "skills", "a1-u1-s2.json"));
    vi.spyOn(console, "log").mockImplementation(() => {});

    const { runGenerate } = await import("../src/generate.js");
    const provider = makeRouter("Fresh");
    const result = await runGenerate({ provider });

    // No blueprint call, and only the one missing skill (draft + self-review).
    expect(provider.calls.length).toBe(2);
    for (const c of provider.calls) expect(c.prompt).toContain("a1-u1-s2");
    const titles = result.units.flatMap((u) => u.skills.map((s) => [s.id, s.title]));
    expect(titles).toEqual([
      ["a1-u1-s1", "Cached"],
      ["a1-u1-s2", "Fresh"],
      ["a1-u2-s1", "Cached"],
    ]);
    const onDisk = JSON.parse(await readFile(path.join(root, "generated", "course.json"), "utf-8"));
    expect(onDisk).toEqual(result);
  });

  it("pin C04-AC-7: runGenerate with force generates the blueprint and all skills, then assembles the course", async () => {
    const course = makeCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    for (const s of course.units.flatMap((u) => u.skills)) {
      await writeJson(path.join(root, "generated", "skills", `${s.id}.json`), { ...s, title: "Cached" });
    }
    vi.spyOn(console, "log").mockImplementation(() => {});

    const { runGenerate } = await import("../src/generate.js");
    const provider = makeRouter("Fresh");
    const result = await runGenerate({ provider, force: true });

    // 1 blueprint call + 3 skills x (draft + self-review).
    expect(provider.calls.length).toBe(7);
    expect(provider.calls[0]!.prompt).toContain("Design a CEFR-aligned course skeleton");
    expect(result.units.flatMap((u) => u.skills.map((s) => s.title))).toEqual([
      "Fresh",
      "Fresh",
      "Fresh",
    ]);
    const onDisk = JSON.parse(await readFile(path.join(root, "generated", "course.json"), "utf-8"));
    expect(onDisk).toEqual(result);
  });

  // ── C05 ────────────────────────────────────────────────────────────────────

  const errorsOf = (c: Course) => validateCourse(c).issues.filter((i) => i.level === "error");

  it("pin C05-AC-7: duplicate choices in a multiple_choice or listen_choose exercise are errors", () => {
    expect(validateCourse(makeCourse()).errorCount).toBe(0);

    const mc = makeCourse();
    const mcEx = mc.units[0]!.skills[0]!.lessons[0]!.exercises[0]!;
    if (mcEx.type !== "multiple_choice") throw new Error("fixture");
    mcEx.choices = [mcEx.answer, "nešto", "nešto"];
    const mcErrors = errorsOf(mc);
    expect(mcErrors).toHaveLength(1);
    expect(mcErrors[0]!.message).toContain("a1-u1-s1-l1-e1");
    expect(mcErrors[0]!.message).toContain("duplicate entries in choices");

    const lc = makeCourse();
    const lcEx = lc.units[0]!.skills[0]!.lessons[0]!.exercises[3]!;
    if (lcEx.type !== "listen_choose") throw new Error("fixture");
    lcEx.choices = ["hello", "bye", "bye"];
    const lcErrors = errorsOf(lc);
    expect(lcErrors).toHaveLength(1);
    expect(lcErrors[0]!.message).toContain("a1-u1-s1-l1-e4");
    expect(lcErrors[0]!.message).toContain("duplicate entries in choices");
  });

  it("pin C05-AC-7: a blank vocab translation, a blank prompt and a blank targetPhrase are errors", () => {
    const vocab = makeCourse();
    vocab.units[0]!.skills[0]!.vocab[0]!.en = "   ";
    const vocabErrors = errorsOf(vocab);
    expect(vocabErrors).toHaveLength(1);
    expect(vocabErrors[0]!.message).toContain("a1-u1-s1");
    expect(vocabErrors[0]!.message).toContain("empty translation");

    const vocabBs = makeCourse();
    vocabBs.units[0]!.skills[0]!.vocab[1]!.bs = " ";
    expect(errorsOf(vocabBs).some((e) => e.message.includes("empty translation"))).toBe(true);

    const prompt = makeCourse();
    prompt.units[0]!.skills[0]!.lessons[0]!.exercises[4]!.prompt = "  ";
    const promptErrors = errorsOf(prompt);
    expect(promptErrors).toHaveLength(1);
    expect(promptErrors[0]!.message).toBe("a1-u1-s1-l1-e5: empty prompt");

    const speak = makeCourse();
    const speakEx = speak.units[0]!.skills[0]!.lessons[0]!.exercises[4]!;
    if (speakEx.type !== "speak") throw new Error("fixture");
    speakEx.targetPhrase = "  ";
    const speakErrors = errorsOf(speak);
    expect(speakErrors).toHaveLength(1);
    expect(speakErrors[0]!.message).toContain("a1-u1-s1-l1-e5");
    expect(speakErrors[0]!.message).toContain("missing targetPhrase");

    const listen = makeCourse();
    const listenEx = listen.units[0]!.skills[0]!.lessons[0]!.exercises[3]!;
    if (listenEx.type !== "listen_choose") throw new Error("fixture");
    listenEx.targetPhrase = "  ";
    const listenErrors = errorsOf(listen);
    expect(listenErrors).toHaveLength(1);
    expect(listenErrors[0]!.message).toContain("a1-u1-s1-l1-e4");
    expect(listenErrors[0]!.message).toContain("missing targetPhrase");
  });

  it("pin C05-AC-9: a listen_choose answer missing from its choices is an error", () => {
    const c = makeCourse();
    const ex = c.units[0]!.skills[0]!.lessons[0]!.exercises[3]!;
    if (ex.type !== "listen_choose") throw new Error("fixture");
    ex.choices = ["bye", "yes", "no"];
    const errs = errorsOf(c);
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("a1-u1-s1-l1-e4");
    expect(errs[0]!.message).toContain("found 0");
  });

  it("pin C05-AC-9: an answer held more than once by a multiple_choice or listen_choose exercise is an error", () => {
    const mc = makeCourse();
    const mcEx = mc.units[0]!.skills[0]!.lessons[0]!.exercises[0]!;
    if (mcEx.type !== "multiple_choice") throw new Error("fixture");
    mcEx.choices = [mcEx.answer, mcEx.answer.toUpperCase(), "nešto"];
    const mcErrors = errorsOf(mc).filter((e) => e.message.includes("a1-u1-s1-l1-e1"));
    expect(mcErrors.some((e) => e.message.includes("found 2"))).toBe(true);

    const lc = makeCourse();
    const lcEx = lc.units[0]!.skills[0]!.lessons[0]!.exercises[3]!;
    if (lcEx.type !== "listen_choose") throw new Error("fixture");
    lcEx.choices = ["hello", "hello ", "bye"];
    const lcErrors = errorsOf(lc).filter((e) => e.message.includes("a1-u1-s1-l1-e4"));
    expect(lcErrors.some((e) => e.message.includes("found 2"))).toBe(true);
  });

  it("pin C05-AC-9: each missing letter and each missing digraph gets its own error", () => {
    const base = makeCourse();
    for (const s of base.units.flatMap((u) => u.skills)) s.grammarTip = "plain ascii tip";
    const c = JSON.parse(JSON.stringify(base).replace(/[čćđšž]/g, "a")) as Course;
    const errs = errorsOf(c).map((e) => e.message);
    for (const d of ["č", "ć", "đ", "š", "ž"]) {
      expect(errs.filter((m) => m === `Diacritic "${d}" not found anywhere in the course`)).toHaveLength(1);
    }
    for (const dg of ["dž", "lj", "nj"]) {
      expect(errs.filter((m) => m === `Digraph "${dg}" not found anywhere in the course`)).toHaveLength(1);
    }
    expect(errs).toHaveLength(8);

    // Only the absent ones are reported once some are present.
    c.units[0]!.skills[0]!.grammarTip = "čaj and ljeto";
    const rest = errorsOf(c).map((e) => e.message);
    expect(rest).toHaveLength(6);
    expect(rest.some((m) => m.includes('"č"') || m.includes('"lj"'))).toBe(false);
    expect(rest.some((m) => m.includes('"nj"'))).toBe(true);
  });

  it("pin C05-AC-8: npm run validate prints one line per issue and a count line with PASS, exiting 0 without errors", async () => {
    const c = makeCourse();
    // The same bs word with another translation in two skills gives one warning.
    c.units[1]!.skills[0]!.vocab[0] = { bs: "hvala", en: "something else" };
    await mkdir(path.join(root, "generated"), { recursive: true });
    await writeJson(path.join(root, "generated", "course.json"), c);

    const r = runTsx("validate.ts", [], root);
    expect(r.status).toBe(0);
    const lines = r.stdout.split("\n").filter((l) => l.trim() !== "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\[WARNING\] /);
    expect(lines[0]).toContain("hvala");
    expect(lines[1]).toBe("0 error(s), 1 warning(s) — PASS");
  }, 60_000);

  it("pin C05-AC-8: npm run validate prints one line per error and warning, FAIL, and exits non-zero on any error", async () => {
    const c = makeCourse();
    c.units[1]!.skills[0]!.vocab[0] = { bs: "hvala", en: "something else" };
    const mcEx = c.units[0]!.skills[0]!.lessons[0]!.exercises[0]!;
    if (mcEx.type !== "multiple_choice") throw new Error("fixture");
    mcEx.choices = [mcEx.answer, "nešto", "nešto"];
    c.units[0]!.skills[0]!.lessons[0]!.exercises[4]!.prompt = "  ";
    await mkdir(path.join(root, "generated"), { recursive: true });
    await writeJson(path.join(root, "generated", "course.json"), c);

    const r = runTsx("validate.ts", [], root);
    expect(r.status).not.toBe(0);
    const lines = r.stdout.split("\n").filter((l) => l.trim() !== "");
    expect(lines.filter((l) => l.startsWith("[ERROR] "))).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith("[WARNING] "))).toHaveLength(1);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe("2 error(s), 1 warning(s) — FAIL");
  }, 60_000);

  // ── C07 ────────────────────────────────────────────────────────────────────

  it("pin C07-AC-1: parseCsv reads back what toCsvRow writes, with quotes, commas and line breaks", () => {
    const rows = [
      ["id", "plain", "empty", "last"],
      ["a-1", 'say "hi"', "", "x,y,z"],
      ["a-2", "line1\nline2", "tail,", 'both "q", and\nbreak'],
      ["a-3", "crlf\r\ninside", '"', ""],
      ["a-4", "čaj, kuća", "  spaced  ", '""'],
    ];
    const text = `${rows.map(toCsvRow).join("\n")}\n`;
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv(toCsvRow(["only", 'q"uote']))).toEqual([["only", 'q"uote']]);
  });

  it("pin C07-AC-2: export-review writes one .md and one .csv per unit with vocab, pair and target rows", async () => {
    const course = makeCourse();
    await mkdir(path.join(root, "generated"), { recursive: true });
    await writeJson(path.join(root, "generated", "course.json"), course);

    const { exportReview } = await import("../src/export-review.js");
    const { REVIEW_EXPORT_DIR } = await import("../src/paths.js");
    const result = await exportReview();

    expect(result.unitIds).toEqual(["a1-u1", "a1-u2"]);
    expect((await readdir(REVIEW_EXPORT_DIR)).sort()).toEqual([
      "a1-u1.csv",
      "a1-u1.md",
      "a1-u2.csv",
      "a1-u2.md",
    ]);

    const rows1 = parseCsv(await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u1.csv"), "utf-8"));
    expect(rows1[0]).toEqual(["id", "bosnian", "english", "notes", "correction"]);
    const body = (rows: string[][]) => rows.slice(1).map((r) => r.slice(0, 3));
    const skillRows = (s: string, w1: string, w2: string) => [
      [`${s}-vocab-1`, w1, `en-${w1}`],
      [`${s}-vocab-2`, w2, `en-${w2}`],
      [`${s}-l1-e3-pair-1`, w1, `en-${w1}`],
      [`${s}-l1-e3-pair-2`, w2, `en-${w2}`],
      [`${s}-l1-e4-target`, w1, "hello"],
      [`${s}-l1-e5-target`, "dobar dan", ""],
    ];
    expect(body(rows1)).toEqual([
      ...skillRows("a1-u1-s1", "hvala", "molim"),
      ...skillRows("a1-u1-s2", "kuća", "grad"),
    ]);
    for (const r of rows1.slice(1)) expect(r[4]).toBe("");

    const rows2 = parseCsv(await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u2.csv"), "utf-8"));
    expect(body(rows2)).toEqual(skillRows("a1-u2-s1", "voda", "kruh"));
    expect(result.rowCount).toBe(18);

    const md = await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u1.md"), "utf-8");
    expect(md).toContain("| ID | Bosnian | English | Notes | Correction |");
    for (const r of rows1.slice(1)) expect(md).toContain(`| ${r[0]} |`);
    expect(md).not.toContain("a1-u1-s1-l1-e1");
  });

  // apply-review fixture: unit a1-u1 (s1, s2), unit a1-u2 (s1), plus a CSV of corrections.
  async function setupApply(csvRows: string[][]): Promise<Course> {
    const course = makeCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    await mkdir(path.join(root, "review-export"), { recursive: true });
    const header = ["id", "bosnian", "english", "notes", "correction"];
    const text = `${[header, ...csvRows].map(toCsvRow).join("\n")}\n`;
    await writeFile(path.join(root, "review-export", "a1-u1.csv"), text, "utf-8");
    return course;
  }

  const readSkill = async (id: string): Promise<Skill> =>
    JSON.parse(await readFile(path.join(root, "generated", "skills", `${id}.json`), "utf-8"));

  it("pin C07-AC-3: apply-review applies a plain value to the Bosnian text and an en: value to the English", async () => {
    await setupApply([
      ["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "hvala lijepa"],
      ["a1-u1-s1-vocab-2", "molim", "en-molim", "", "en: please"],
      ["a1-u1-s1-l1-e3-pair-1", "hvala", "en-hvala", "", "hvala vam"],
      ["a1-u1-s1-l1-e3-pair-2", "molim", "en-molim", "", "en:you are welcome"],
      ["a1-u1-s1-l1-e4-target", "hvala", "hello", "", "zdravo"],
      ["a1-u1-s1-l1-e5-target", "dobar dan", "", "", "dobro jutro"],
      ["a1-u1-s2-vocab-1", "kuća", "en-kuća", "", "en:home"],
      ["a1-u1-s2-vocab-2", "grad", "en-grad", "", ""],
    ]);
    const { applyReview } = await import("../src/apply-review.js");
    const result = await applyReview("a1-u1");
    expect(result.applied).toBe(7);

    const s1 = await readSkill("a1-u1-s1");
    expect(s1.vocab[0]).toEqual({ bs: "hvala lijepa", en: "en-hvala" });
    expect(s1.vocab[1]).toEqual({ bs: "molim", en: "please" });
    const ex = s1.lessons[0]!.exercises;
    const pairs = ex[2]!;
    if (pairs.type !== "match_pairs") throw new Error("fixture");
    expect(pairs.pairs[0]).toEqual({ bs: "hvala vam", en: "en-hvala" });
    expect(pairs.pairs[1]).toEqual({ bs: "molim", en: "you are welcome" });
    const listen = ex[3]!;
    if (listen.type !== "listen_choose") throw new Error("fixture");
    expect(listen.targetPhrase).toBe("zdravo");
    expect(listen.answer).toBe("hello");
    const speak = ex[4]!;
    if (speak.type !== "speak") throw new Error("fixture");
    expect(speak.targetPhrase).toBe("dobro jutro");

    const s2 = await readSkill("a1-u1-s2");
    expect(s2.vocab[0]).toEqual({ bs: "kuća", en: "home" });
    expect(s2.vocab[1]).toEqual({ bs: "grad", en: "en-grad" });
  });

  it("pin C07-AC-3: a row without a -u<n>-s<n> part, or naming a missing item of an existing skill, is skipped with a warning", async () => {
    await setupApply([
      ["bogus-row", "x", "y", "", "changed"],
      ["a1-u1-s1-vocab-99", "x", "y", "", "changed"],
      ["a1-u1-s1-l1-e3-pair-9", "x", "y", "", "changed"],
      ["a1-u1-s1-l1-e9-target", "x", "y", "", "changed"],
      ["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "ispravljeno"],
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { applyReview } = await import("../src/apply-review.js");
    const result = await applyReview("a1-u1");

    expect(result.applied).toBe(1);
    const warnings = warn.mock.calls.map((c) => String(c[0]));
    expect(warnings).toHaveLength(4);
    for (const id of ["bogus-row", "a1-u1-s1-vocab-99", "a1-u1-s1-l1-e3-pair-9", "a1-u1-s1-l1-e9-target"]) {
      expect(warnings.filter((w) => w.includes(`"${id}"`))).toHaveLength(1);
    }
    const s1 = await readSkill("a1-u1-s1");
    expect(s1.vocab[0]!.bs).toBe("ispravljeno");
    expect(s1.vocab[1]).toEqual({ bs: "molim", en: "en-molim" });
  });

  it("pin C07-AC-3: a row naming a skill file that does not exist fails the run before anything is written", async () => {
    await setupApply([
      ["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "ispravljeno"],
      ["a1-u1-s9-vocab-1", "x", "y", "", "changed"],
    ]);
    const before = await readFile(path.join(root, "generated", "skills", "a1-u1-s1.json"), "utf-8");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { applyReview } = await import("../src/apply-review.js");
    await expect(applyReview("a1-u1")).rejects.toThrow();

    expect(await readFile(path.join(root, "generated", "skills", "a1-u1-s1.json"), "utf-8")).toBe(before);
    expect((await readSkill("a1-u1-s1")).reviewStatus).toBe("unreviewed");
    expect((await readSkill("a1-u1-s2")).reviewStatus).toBe("unreviewed");
    expect(existsSync(path.join(root, "generated", "course.json"))).toBe(false);
  });

  it("pin C07-AC-4: apply-review sets every skill file named <unitId>-s*.json to reviewed and no other", async () => {
    await setupApply([["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "ispravljeno"]]);
    const { applyReview } = await import("../src/apply-review.js");
    const result = await applyReview("a1-u1");

    expect(result.unitId).toBe("a1-u1");
    expect(result.skillsMarkedReviewed.sort()).toEqual(["a1-u1-s1", "a1-u1-s2"]);
    expect((await readSkill("a1-u1-s1")).reviewStatus).toBe("reviewed");
    expect((await readSkill("a1-u1-s2")).reviewStatus).toBe("reviewed");
    expect((await readSkill("a1-u2-s1")).reviewStatus).toBe("unreviewed");
  });

  it("pin C07-AC-4: apply-review writes the skill files back, with the corrections", async () => {
    await setupApply([["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "ispravljeno"]]);
    const untouched = await readFile(path.join(root, "generated", "skills", "a1-u2-s1.json"), "utf-8");
    const { applyReview } = await import("../src/apply-review.js");
    await applyReview("a1-u1");

    const raw = await readFile(path.join(root, "generated", "skills", "a1-u1-s1.json"), "utf-8");
    expect(raw.endsWith("\n")).toBe(true);
    const s1 = JSON.parse(raw);
    expect(s1.vocab[0].bs).toBe("ispravljeno");
    expect(s1.reviewStatus).toBe("reviewed");
    expect(await readFile(path.join(root, "generated", "skills", "a1-u2-s1.json"), "utf-8")).toBe(untouched);
  });

  it("pin C07-AC-4: apply-review reassembles course.json", async () => {
    await setupApply([["a1-u1-s1-vocab-1", "hvala", "en-hvala", "", "ispravljeno"]]);
    expect(existsSync(path.join(root, "generated", "course.json"))).toBe(false);
    const { applyReview } = await import("../src/apply-review.js");
    await applyReview("a1-u1");

    const course = CourseSchema.parse(
      JSON.parse(await readFile(path.join(root, "generated", "course.json"), "utf-8")),
    );
    expect(course.units.map((u) => u.id)).toEqual(["a1-u1", "a1-u2"]);
    expect(course.units[0]!.skills.map((s) => s.reviewStatus)).toEqual(["reviewed", "reviewed"]);
    expect(course.units[0]!.skills[0]!.vocab[0]!.bs).toBe("ispravljeno");
    expect(course.units[1]!.skills[0]!.reviewStatus).toBe("unreviewed");
  });

  it("pin C07-AC-5: apply-review without a unit id prints its usage and exits non-zero", () => {
    const r = runTsx("apply-review.ts", [], root);
    expect(r.status).not.toBe(0);
    expect(r.status).not.toBeNull();
    expect(`${r.stdout}${r.stderr}`).toContain("Usage: apply-review <unitId>");
  }, 60_000);
});

// ── C11: sentence pool, instructions ─────────────────────────────────────────

// The new exports are read through dynamic imports typed loosely, so a missing
// export fails the one case that uses it (not the whole file, not the typecheck).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const KEYS = ["translate", "translate_sentence", "choose_word", "listen", "match", "build", "say"];

function makeInstructions(status: "unreviewed" | "reviewed" = "unreviewed"): Loose {
  const items: Record<string, { bs: string; en: string }> = {};
  for (const k of KEYS) items[k] = { bs: `uputa-${k}-zz`, en: `instruction ${k} zz` };
  return { reviewStatus: status, items };
}

function sentence(bs: string, en: string, words: string[]): Loose {
  return { bs, en, words };
}

/** makeCourse() with sentence pools: s1 has two, s2 one, the second unit's skill one. */
function makePoolCourse(): Loose {
  const c: Loose = makeCourse();
  c.units[0].skills[0].sentences = [
    sentence("Hvala lijepa.", "Thank you very much.", ["hvala"]),
    sentence("Molim te, hvala.", "Please, thanks.", ["molim", "hvala"]),
  ];
  c.units[0].skills[1].sentences = [sentence("Kuća je velika.", "The house is big.", ["kuća"])];
  c.units[1].skills[0].sentences = [sentence("Voda je hladna.", "The water is cold.", ["voda"])];
  return c;
}

function useRoot(prefix: string): () => string {
  let root = "";
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), prefix));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = root;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.CONTENT_DATA_ROOT;
    await rm(root, { recursive: true, force: true });
  });
  return () => root;
}

describe("schema", () => {
  it("C11-AC-1: a course with sentences and instructions parses and keeps both", async () => {
    const mod: Loose = await import("../src/schema.js");
    const c = makePoolCourse();
    c.instructions = makeInstructions();
    const parsed: Loose = CourseSchema.parse(c);
    expect(parsed.units[0].skills[0].sentences).toEqual(c.units[0].skills[0].sentences);
    expect(parsed.units[1].skills[0].sentences).toEqual(c.units[1].skills[0].sentences);
    expect(parsed.instructions).toEqual(c.instructions);
    expect(mod.InstructionsSchema.safeParse(makeInstructions("reviewed")).success).toBe(true);

    const withHash = makePoolCourse();
    withHash.units[0].skills[0].sentences[0].audioHash = "abc123";
    expect((CourseSchema.parse(withHash) as Loose).units[0].skills[0].sentences[0].audioHash).toBe("abc123");
  });

  it("C11-AC-1: a course without sentences or instructions parses", async () => {
    const mod: Loose = await import("../src/schema.js");
    expect(mod.InstructionsSchema).toBeDefined();
    const parsed: Loose = CourseSchema.parse(makeCourse());
    expect(parsed.instructions).toBeUndefined();
    expect(parsed.units[0].skills[0].sentences).toBeUndefined();
    expect(CourseSchema.safeParse(makeCourse()).success).toBe(true);
  });

  it("C11-AC-1: an empty words, an instruction without bs, an items missing a key and an unknown key are rejected", async () => {
    const mod: Loose = await import("../src/schema.js");
    const good = makePoolCourse();
    good.instructions = makeInstructions();
    expect(CourseSchema.safeParse(good).success).toBe(true);
    expect(mod.InstructionsSchema.safeParse(good.instructions).success).toBe(true);

    const emptyWords = structuredClone(good);
    emptyWords.units[0].skills[0].sentences[0].words = [];
    expect(CourseSchema.safeParse(emptyWords).success).toBe(false);

    const blankBs = structuredClone(good);
    blankBs.units[0].skills[0].sentences[0].bs = "";
    expect(CourseSchema.safeParse(blankBs).success).toBe(false);

    const noBs = structuredClone(good);
    delete noBs.instructions.items.build.bs;
    expect(CourseSchema.safeParse(noBs).success).toBe(false);
    expect(mod.InstructionsSchema.safeParse(noBs.instructions).success).toBe(false);

    const missing = structuredClone(good);
    delete missing.instructions.items.say;
    expect(CourseSchema.safeParse(missing).success).toBe(false);
    expect(mod.InstructionsSchema.safeParse(missing.instructions).success).toBe(false);

    const unknown = structuredClone(good);
    unknown.instructions.items.extra = { bs: "x", en: "y" };
    expect(CourseSchema.safeParse(unknown).success).toBe(false);
    expect(mod.InstructionsSchema.safeParse(unknown.instructions).success).toBe(false);
  });
});

describe("pool ids", () => {
  it("C11-AC-2: poolItemId and instructionPoolId give the pool ids", async () => {
    const mod: Loose = await import("../src/schema.js");
    expect(mod.poolItemId("vocab", "a1-u1-s1", 3)).toBe("a1-u1-s1-vocab-3");
    expect(mod.poolItemId("sentence", "a1-u1-s1", 2)).toBe("a1-u1-s1-sentence-2");
    expect(mod.instructionPoolId("build")).toBe("instruction-build");
  });

  it("C11-AC-2: INSTRUCTION_KEYS lists the seven keys in order", async () => {
    const mod: Loose = await import("../src/schema.js");
    expect([...mod.INSTRUCTION_KEYS]).toEqual([
      "translate",
      "translate_sentence",
      "choose_word",
      "listen",
      "match",
      "build",
      "say",
    ]);
  });
});

describe("instructions file", () => {
  const getRoot = useRoot("content-c11-instr-");

  it("C11-AC-3: assembleCourse copies instructions.json into course.json when it exists, and writes none without it", async () => {
    const root = getRoot();
    const course = makeCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    const instructions = makeInstructions("reviewed");
    const paths: Loose = await import("../src/paths.js");
    expect(paths.INSTRUCTIONS_PATH).toBe(path.join(root, "generated", "instructions.json"));
    await writeJson(paths.INSTRUCTIONS_PATH, instructions);

    const { assembleCourse } = await import("../src/generate.js");
    const result: Loose = await assembleCourse();
    expect(result.instructions).toEqual(instructions);
    const onDisk = JSON.parse(await readFile(path.join(root, "generated", "course.json"), "utf-8"));
    expect(onDisk.instructions).toEqual(instructions);
    expect(onDisk.units.map((u: { id: string }) => u.id)).toEqual(["a1-u1", "a1-u2"]);

    await rm(paths.INSTRUCTIONS_PATH);
    const without: Loose = await assembleCourse();
    expect(without.instructions).toBeUndefined();
    const onDisk2 = JSON.parse(await readFile(path.join(root, "generated", "course.json"), "utf-8"));
    expect("instructions" in onDisk2).toBe(false);
    expect(onDisk2).toEqual(course);
  });
});

describe("validation", () => {
  const issuesOf = async (c: Loose, skillId: string) => {
    const v: Loose = await import("../src/validate.js");
    return v.validateSentences(c, skillId) as Array<{ level: string; message: string }>;
  };
  const errorsOfSkill = async (c: Loose, skillId: string) =>
    (await issuesOf(c, skillId)).filter((i) => i.level === "error");

  it("C11-AC-4: a words text of a later skill is an error naming the pool id", async () => {
    const c = makePoolCourse();
    c.units[0].skills[0].sentences = [sentence("Kuća je tu.", "The house is here.", ["kuća"])];
    const errs = await errorsOfSkill(c, "a1-u1-s1");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("a1-u1-s1-sentence-1");
  });

  it("C11-AC-4: a words text that is no vocab item is an error naming the pool id", async () => {
    const c = makePoolCourse();
    c.units[0].skills[0].sentences = [
      sentence("Hvala lijepa.", "Thank you.", ["hvala"]),
      sentence("Nešto drugo.", "Something else.", ["nepostojeće"]),
    ];
    const errs = await errorsOfSkill(c, "a1-u1-s1");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("a1-u1-s1-sentence-2");
    expect(errs[0]!.message).not.toContain("a1-u1-s1-sentence-1");
  });

  it("C11-AC-4: a words text that differs from a vocab item only by case and a trailing ? is fine", async () => {
    const c = makePoolCourse();
    c.units[0].skills[0].sentences = [sentence("Hvala?", "Thanks?", ["HVALA?"])];
    expect(await issuesOf(c, "a1-u1-s1")).toEqual([]);
    c.units[0].skills[0].sentences = [sentence("Hvala?", "Thanks?", ["  Hvala ?! "])];
    expect(await errorsOfSkill(c, "a1-u1-s1")).toEqual([]);
  });

  it("C11-AC-4: a duplicate sentence is an error naming its pool id", async () => {
    const c = makePoolCourse();
    c.units[0].skills[0].sentences = [
      sentence("Hvala lijepa.", "Thank you very much.", ["hvala"]),
      sentence("hvala lijepa", "Thanks a lot.", ["hvala"]),
    ];
    const errs = await errorsOfSkill(c, "a1-u1-s1");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("a1-u1-s1-sentence-2");
  });

  it("C11-AC-4: a sentence naming an earlier skill's word is fine, in the same unit and an earlier unit", async () => {
    const c = makePoolCourse();
    c.units[0].skills[1].sentences = [sentence("Hvala za kuću.", "Thanks for the house.", ["hvala", "kuća"])];
    expect(await errorsOfSkill(c, "a1-u1-s2")).toEqual([]);
    c.units[1].skills[0].sentences = [sentence("Molim vodu.", "Water, please.", ["molim", "voda"])];
    expect(await errorsOfSkill(c, "a1-u2-s1")).toEqual([]);
    // And the whole pool of the fixture is clean.
    expect(await errorsOfSkill(makePoolCourse(), "a1-u1-s1")).toEqual([]);
  });

  it("C11-AC-4: validateCourse reports errors of sentences, naming the pool id", () => {
    const c = makePoolCourse();
    c.units[0].skills[0].sentences = [sentence("Kuća je tu.", "The house is here.", ["kuća"])];
    const report = validateCourse(c);
    expect(report.ok).toBe(false);
    expect(
      report.issues.some((i) => i.level === "error" && i.message.includes("a1-u1-s1-sentence-1")),
    ).toBe(true);
  });

  it("C11-AC-4: validateCourse warns of a skill without sentences and a word in fewer than two, and stays ok", () => {
    const c = makePoolCourse();
    const report = validateCourse(c);
    expect(report.errorCount).toBe(0);
    expect(report.ok).toBe(true);
    const warnings = report.issues.filter((i) => i.level === "warning").map((i) => i.message);
    expect(report.warningCount).toBe(warnings.length);
    // a1-u2-s1 has a pool, a1-u1-s1 too; drop the pool of a1-u1-s2 to get a skill without sentences.
    const c2 = makePoolCourse();
    delete c2.units[0].skills[1].sentences;
    const w2 = validateCourse(c2)
      .issues.filter((i) => i.level === "warning")
      .map((i) => i.message);
    expect(w2.some((m) => m.includes("a1-u1-s2"))).toBe(true);
    // "kuća" of a1-u1-s2 now in no sentence; "molim" is in one sentence only (a1-u1-s1-sentence-2).
    expect(warnings.some((m) => m.includes("molim"))).toBe(true);
    // "hvala" is in two sentences of its skill: no warning for it.
    expect(warnings.some((m) => m.includes("hvala"))).toBe(false);
    expect(validateCourse(c2).ok).toBe(true);
  });

  it("C11-AC-4: a course whose only diacritics are in a sentence passes the course-wide diacritic check", () => {
    const base = makeCourse();
    for (const s of base.units.flatMap((u) => u.skills)) s.grammarTip = "plain ascii tip";
    const c = JSON.parse(JSON.stringify(base).replace(/[čćđšž]/g, "a")) as Loose;
    const diacriticErrors = (course: Loose) =>
      validateCourse(course).issues.filter((i) => i.level === "error" && /Diacritic|Digraph/.test(i.message));
    expect(diacriticErrors(c)).toHaveLength(8);

    c.units[0].skills[0].sentences = [sentence("č ć đ š ž dž lj nj", "all of them", ["hvala"])];
    expect(diacriticErrors(c)).toEqual([]);
    expect(validateCourse(c).ok).toBe(true);
  });
});

describe("audio", () => {
  const getRoot = useRoot("content-c11-audio-");

  it("C11-AC-5: a dry run records each sentence once per voice, stamps its audioHash and gives instructions no entry", async () => {
    const root = getRoot();
    const course = makePoolCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    const instructions = makeInstructions();
    await writeJson(path.join(root, "generated", "instructions.json"), instructions);
    vi.spyOn(console, "log").mockImplementation(() => {});

    const voices = ["bs-BA-VesnaNeural", "bs-BA-GoranNeural"];
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const result = await synthesizeAudio({ voices });
    expect(result.dryRun).toBe(true);

    const entries = Object.entries(result.manifest);
    const sentences = course.units.flatMap((u: Loose) => u.skills.flatMap((s: Loose) => s.sentences));
    expect(sentences).toHaveLength(4);
    for (const s of sentences) {
      const mine = entries.filter(([, e]) => e.text === s.bs);
      expect(mine.map(([, e]) => e.voice).sort(), s.bs).toEqual([...voices].sort());
      for (const v of voices) expect(result.manifest[contentHash(s.bs, v)]?.text).toBe(s.bs);
    }
    const texts = new Set(entries.map(([, e]) => e.text));
    for (const k of KEYS) {
      expect(texts.has(instructions.items[k].bs)).toBe(false);
      expect(texts.has(instructions.items[k].en)).toBe(false);
    }
    const onDisk = JSON.parse(await readFile(path.join(root, "audio-out", "manifest.json"), "utf-8"));
    expect(onDisk).toEqual(result.manifest);

    const readSk = async (id: string): Promise<Loose> =>
      JSON.parse(await readFile(path.join(root, "generated", "skills", `${id}.json`), "utf-8"));
    const s1 = await readSk("a1-u1-s1");
    expect(s1.sentences).toHaveLength(2);
    expect(s1.sentences[0].audioHash).toBe(contentHash("Hvala lijepa.", voices[0]!));
    expect(s1.sentences[1].audioHash).toBe(contentHash("Molim te, hvala.", voices[0]!));
    expect((await readSk("a1-u1-s2")).sentences[0].audioHash).toBe(contentHash("Kuća je velika.", voices[0]!));
    expect((await readSk("a1-u2-s1")).sentences[0].audioHash).toBe(contentHash("Voda je hladna.", voices[0]!));
    // The vocab stamps are unchanged in kind.
    expect(s1.vocab[0].audioHash).toBe(contentHash("hvala", voices[0]!));
  });
});

describe("review export", () => {
  const getRoot = useRoot("content-c11-export-");

  const readCsv = async (dir: string, unit: string) => parseCsv(await readFile(path.join(dir, `${unit}.csv`), "utf-8"));

  it("C11-AC-6: a unit's .md and .csv have a row per sentence after its vocab rows, and the first unit's files the seven instruction rows", async () => {
    const root = getRoot();
    const course = makePoolCourse();
    course.instructions = makeInstructions();
    await mkdir(path.join(root, "generated"), { recursive: true });
    await writeJson(path.join(root, "generated", "course.json"), course);

    const { exportReview } = await import("../src/export-review.js");
    const { REVIEW_EXPORT_DIR } = await import("../src/paths.js");
    await exportReview();

    const rows1 = (await readCsv(REVIEW_EXPORT_DIR, "a1-u1")).slice(1);
    const rows2 = (await readCsv(REVIEW_EXPORT_DIR, "a1-u2")).slice(1);
    const md1 = await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u1.md"), "utf-8");
    const md2 = await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u2.md"), "utf-8");
    const ids = (rows: string[][]) => rows.map((r) => r[0]!);

    const checkSkill = (rows: string[][], md: string, skill: Loose) => {
      const mine = rows.filter((r) => r[0]!.startsWith(`${skill.id}-`));
      const lastVocab = Math.max(...mine.map((r, i) => (r[0]!.includes("-vocab-") ? i : -1)));
      skill.sentences.forEach((s: Loose, i: number) => {
        const id = `${skill.id}-sentence-${i + 1}`;
        const at = mine.findIndex((r) => r[0] === id);
        expect(at, id).toBeGreaterThan(lastVocab);
        expect(mine[at]!.slice(0, 4)).toEqual([id, s.bs, s.en, `sentence · words: ${s.words.join(", ")}`]);
        expect(mine[at]![4]).toBe("");
        expect(md).toContain(`| ${id} | ${s.bs} | ${s.en} | sentence · words: ${s.words.join(", ")} | |`);
      });
      // The sentence rows keep their order, and the skill's rows are one block.
      const sentenceIds = ids(mine).filter((id) => id.includes("-sentence-"));
      expect(sentenceIds).toEqual(skill.sentences.map((_: Loose, i: number) => `${skill.id}-sentence-${i + 1}`));
    };
    checkSkill(rows1, md1, course.units[0].skills[0]);
    checkSkill(rows1, md1, course.units[0].skills[1]);
    checkSkill(rows2, md2, course.units[1].skills[0]);
    // Skills stay in order: s1's rows all before s2's.
    const lastS1 = Math.max(...ids(rows1).map((id, i) => (id.startsWith("a1-u1-s1-") ? i : -1)));
    const firstS2 = ids(rows1).findIndex((id) => id.startsWith("a1-u1-s2-"));
    expect(lastS1).toBeLessThan(firstS2);

    // The first unit: seven instruction rows, last, in INSTRUCTION_KEYS order.
    const tail = rows1.slice(-7);
    expect(tail.map((r) => r.slice(0, 4))).toEqual(
      KEYS.map((k) => [`instruction-${k}`, `uputa-${k}-zz`, `instruction ${k} zz`, `instruction · ${k}`]),
    );
    expect(ids(rows1).filter((id) => id.startsWith("instruction-"))).toHaveLength(7);
    for (const k of KEYS) {
      expect(md1).toContain(`| instruction-${k} | uputa-${k}-zz | instruction ${k} zz | instruction · ${k} | |`);
    }
    expect(md1.indexOf("| instruction-translate |")).toBeGreaterThan(md1.indexOf("| a1-u1-s2-sentence-1 |"));
    // The second unit: none.
    expect(ids(rows2).some((id) => id.startsWith("instruction-"))).toBe(false);
    expect(md2).not.toContain("instruction-");
  });

  it("C11-AC-6: a course without sentences or instructions exports the rows buildReviewRows gives for it on main", async () => {
    const root = getRoot();
    const course = makeCourse();
    await mkdir(path.join(root, "generated"), { recursive: true });
    await writeJson(path.join(root, "generated", "course.json"), course);

    const mod: Loose = await import("../src/schema.js");
    expect(mod.INSTRUCTION_KEYS).toHaveLength(7);

    const skillRows = (s: string, w1: string, w2: string) => [
      { id: `${s}-vocab-1`, bs: w1, en: `en-${w1}`, notes: 'vocab · skill "Naslov" (Title)' },
      { id: `${s}-vocab-2`, bs: w2, en: `en-${w2}`, notes: 'vocab · skill "Naslov" (Title)' },
      { id: `${s}-l1-e3-pair-1`, bs: w1, en: `en-${w1}`, notes: 'match_pairs · lesson "Lekcija"' },
      { id: `${s}-l1-e3-pair-2`, bs: w2, en: `en-${w2}`, notes: 'match_pairs · lesson "Lekcija"' },
      { id: `${s}-l1-e4-target`, bs: w1, en: "hello", notes: 'listen_choose target phrase · lesson "Lekcija"' },
      {
        id: `${s}-l1-e5-target`,
        bs: "dobar dan",
        en: "",
        notes: 'speak target phrase (no direct gloss) · lesson "Lekcija"',
      },
    ];
    const expected1 = [...skillRows("a1-u1-s1", "hvala", "molim"), ...skillRows("a1-u1-s2", "kuća", "grad")];
    const expected2 = skillRows("a1-u2-s1", "voda", "kruh");

    const { buildReviewRows, exportReview } = await import("../src/export-review.js");
    expect(buildReviewRows(course.units[0]!)).toEqual(expected1);
    expect(buildReviewRows(course.units[1]!)).toEqual(expected2);

    const { REVIEW_EXPORT_DIR } = await import("../src/paths.js");
    await exportReview();
    const asRows = (rows: string[][]) => rows.slice(1).map((r) => ({ id: r[0], bs: r[1], en: r[2], notes: r[3] }));
    expect(asRows(await readCsv(REVIEW_EXPORT_DIR, "a1-u1"))).toEqual(expected1);
    expect(asRows(await readCsv(REVIEW_EXPORT_DIR, "a1-u2"))).toEqual(expected2);
    const md1 = await readFile(path.join(REVIEW_EXPORT_DIR, "a1-u1.md"), "utf-8");
    for (const r of expected1) expect(md1).toContain(`| ${r.id} | ${r.bs} | ${r.en} | ${r.notes} | |`);
    expect(md1).not.toContain("-sentence-");
    expect(md1).not.toContain("instruction-");
  });
});

describe("apply review", () => {
  const getRoot = useRoot("content-c11-apply-");

  async function setup(csvRows: string[][], withInstructions: boolean): Promise<Loose> {
    const root = getRoot();
    const course = makePoolCourse();
    await writeSkillFiles(root, course);
    await writeJson(path.join(root, "generated", "blueprint.json"), blueprintOf(course));
    if (withInstructions) await writeJson(path.join(root, "generated", "instructions.json"), makeInstructions());
    await mkdir(path.join(root, "review-export"), { recursive: true });
    const header = ["id", "bosnian", "english", "notes", "correction"];
    const text = `${[header, ...csvRows].map(toCsvRow).join("\n")}\n`;
    await writeFile(path.join(root, "review-export", "a1-u1.csv"), text, "utf-8");
    return course;
  }

  const readJson = async (...p: string[]): Promise<Loose> =>
    JSON.parse(await readFile(path.join(getRoot(), ...p), "utf-8"));

  const corrections = [
    ["a1-u1-s1-sentence-1", "Hvala lijepa.", "Thank you very much.", "sentence · words: hvala", "Hvala puno."],
    ["a1-u1-s1-sentence-2", "Molim te, hvala.", "Please, thanks.", "sentence · words: molim, hvala", "words: hvala,  molim ,hvala"],
    ["a1-u1-s2-sentence-1", "Kuća je velika.", "The house is big.", "sentence · words: kuća", "en: The home is large."],
    ["instruction-build", "uputa-build-zz", "instruction build zz", "instruction · build", "en: Put it together"],
  ];

  it("C11-AC-7: corrections to a sentence's Bosnian, words and English and an instruction's English are applied and reassembled", async () => {
    await setup(corrections, true);
    const { applyReview } = await import("../src/apply-review.js");
    const result = await applyReview("a1-u1");
    expect(result.applied).toBe(4);

    const s1 = await readJson("generated", "skills", "a1-u1-s1.json");
    expect(s1.sentences[0]).toEqual({ bs: "Hvala puno.", en: "Thank you very much.", words: ["hvala"] });
    expect(s1.sentences[1].words).toEqual(["hvala", "molim", "hvala"]);
    expect(s1.sentences[1].bs).toBe("Molim te, hvala.");
    const s2 = await readJson("generated", "skills", "a1-u1-s2.json");
    expect(s2.sentences[0].en).toBe("The home is large.");
    expect(s2.sentences[0].bs).toBe("Kuća je velika.");

    const instr = await readJson("generated", "instructions.json");
    const expected = makeInstructions("reviewed");
    expected.items.build.en = "Put it together";
    expect(instr).toEqual(expected);

    const course = await readJson("generated", "course.json");
    expect(course.units[0].skills[0].sentences[0].bs).toBe("Hvala puno.");
    expect(course.units[0].skills[0].sentences[1].words).toEqual(["hvala", "molim", "hvala"]);
    expect(course.units[0].skills[1].sentences[0].en).toBe("The home is large.");
    expect(course.instructions).toEqual(expected);
    expect(course.instructions.reviewStatus).toBe("reviewed");
  });

  it("C11-AC-7: words: replaces the words with the comma-separated texts after the prefix, each trimmed", async () => {
    await setup(
      [["a1-u1-s1-sentence-1", "Hvala lijepa.", "Thank you very much.", "", "words: kafa, mlijeko"]],
      true,
    );
    const { applyReview } = await import("../src/apply-review.js");
    await applyReview("a1-u1");
    const s1 = await readJson("generated", "skills", "a1-u1-s1.json");
    expect(s1.sentences[0].words).toEqual(["kafa", "mlijeko"]);
    expect(s1.sentences[0].bs).toBe("Hvala lijepa.");
  });

  it("C11-AC-7: applying the second unit's export leaves instructions.json unchanged", async () => {
    const root = getRoot();
    await setup(corrections, true);
    const { applyReview } = await import("../src/apply-review.js");
    await applyReview("a1-u1");
    const after = await readFile(path.join(root, "generated", "instructions.json"), "utf-8");
    expect(JSON.parse(after).reviewStatus).toBe("reviewed");

    // A fresh file, unreviewed, then the second unit's export.
    await writeJson(path.join(root, "generated", "instructions.json"), makeInstructions());
    const before = await readFile(path.join(root, "generated", "instructions.json"), "utf-8");
    const header = ["id", "bosnian", "english", "notes", "correction"];
    const rows = [["a1-u2-s1-sentence-1", "Voda je hladna.", "The water is cold.", "", "Voda je topla."]];
    await writeFile(
      path.join(root, "review-export", "a1-u2.csv"),
      `${[header, ...rows].map(toCsvRow).join("\n")}\n`,
      "utf-8",
    );
    await applyReview("a1-u2");

    expect(await readFile(path.join(root, "generated", "instructions.json"), "utf-8")).toBe(before);
    expect((await readJson("generated", "skills", "a1-u2-s1.json")).sentences[0].bs).toBe("Voda je topla.");
    expect((await readJson("generated", "course.json")).instructions.reviewStatus).toBe("unreviewed");
  });

  it("C11-AC-7: without instructions.json an instruction row with a correction is skipped and no file is created", async () => {
    const root = getRoot();
    await setup(
      [
        ["a1-u1-s1-sentence-1", "Hvala lijepa.", "Thank you very much.", "", "Hvala puno."],
        ["instruction-build", "uputa-build-zz", "instruction build zz", "instruction · build", "en: Put it together"],
      ],
      false,
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { applyReview } = await import("../src/apply-review.js");
    const result = await applyReview("a1-u1");

    expect(result.applied).toBe(1);
    expect((await readJson("generated", "skills", "a1-u1-s1.json")).sentences[0].bs).toBe("Hvala puno.");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("instruction-build"))).toBe(true);
    expect(existsSync(path.join(root, "generated", "instructions.json"))).toBe(false);
    expect("instructions" in (await readJson("generated", "course.json"))).toBe(false);
  });

  it("C11-AC-7: buildReviewRows(unit) without its second parameter gives no instruction row", async () => {
    const { buildReviewRows } = await import("../src/export-review.js");
    const course = makePoolCourse();
    const unit = course.units[0];
    const withInstr = (buildReviewRows as Loose)(unit, makeInstructions()) as Array<{ id: string }>;
    expect(withInstr.filter((r) => r.id.startsWith("instruction-"))).toHaveLength(7);
    expect(withInstr.some((r) => r.id === "a1-u1-s1-sentence-1")).toBe(true);

    const without = buildReviewRows(unit) as Array<{ id: string }>;
    expect(without.some((r) => r.id.startsWith("instruction-"))).toBe(false);
    expect(without.length).toBe(withInstr.length - 7);
  });
});
