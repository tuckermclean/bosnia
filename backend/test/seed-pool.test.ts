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

// ---- B27: pool_items rows ----
import * as b27Schema from "../src/db/schema.js";
import { seedCourse, type AudioManifest, type RawCourse } from "../scripts/seed-course.js";

const B27_GORAN = "bs-BA-GoranNeural";
const B27_VESNA = "bs-BA-VesnaNeural";
const B27_BASE = "https://audio.example.test/audio";
const b27Entry = (url: string, text: string, voice: string) => ({ url, text, voice });
const B27_KEYS = ["translate", "translate_sentence", "choose_word", "listen", "match", "build", "say"];

type B27Voice = { voice: string; url: string };
type B27Vocab = { bs: string; en: string; audioHash?: string };
type B27Sentence = { bs: string; en: string; words: string[]; audioHash?: string };
type B27Opts = {
  s1Vocab?: B27Vocab[];
  s1Sentences?: B27Sentence[];
  s2Vocab?: B27Vocab[];
  s2Sentences?: B27Sentence[];
  s2Review?: "reviewed" | "unreviewed";
  instructions?: boolean;
  fields?: boolean;
};

function b27Course(o: B27Opts = {}): RawCourse {
  const fields = o.fields ?? true;
  const lesson = (sid: string, withEx: boolean) => ({
    id: `${sid}-l1`,
    order: 1,
    title: "Lesson",
    exercises: withEx
      ? [
          { id: `${sid}-e1`, type: "listen_choose" as const, prompt: "P1", answer: "a", choices: ["a", "b"], audioHash: "b27-h-hit" },
          { id: `${sid}-e2`, type: "listen_choose" as const, prompt: "P2", answer: "a", choices: ["a", "b"], audioHash: "b27-h-miss" },
        ]
      : [],
  });
  const course = {
    language: "bs",
    units: [
      {
        id: "b27-u1",
        level: "A1",
        order: 1,
        title: "Unit",
        titleEn: "Unit en",
        theme: "t",
        skills: [
          {
            id: "b27-s1",
            order: 1,
            title: "Skill 1",
            titleEn: "Skill 1 en",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            lessons: [lesson("b27-s1", true)],
            ...(fields
              ? {
                  vocab: o.s1Vocab ?? [
                    { bs: "kuća", en: "house" },
                    { bs: "pas", en: "dog" },
                  ],
                  sentences: o.s1Sentences ?? [{ bs: "Imam kuću.", en: "I have a house.", words: ["kuća"] }],
                }
              : {}),
          },
        ],
      },
      {
        id: "b27-u2",
        level: "A1",
        order: 2,
        title: "Unit 2",
        titleEn: "Unit 2 en",
        theme: "t",
        skills: [
          {
            id: "b27-s2",
            order: 1,
            title: "Skill 2",
            titleEn: "Skill 2 en",
            grammarTip: "tip",
            reviewStatus: o.s2Review ?? "unreviewed",
            lessons: [lesson("b27-s2", false)],
            ...(fields
              ? {
                  vocab: o.s2Vocab ?? [
                    { bs: "mačka", en: "cat" },
                    { bs: "kuća", en: "house" },
                  ],
                  sentences: o.s2Sentences ?? [
                    { bs: "Pas i mačka.", en: "Dog and cat.", words: ["mačka", "Pas!", "nigdje", "mačka"] },
                    { bs: "Kuća.", en: "House.", words: ["kuća"] },
                  ],
                }
              : {}),
          },
        ],
      },
    ],
    ...(o.instructions
      ? {
          instructions: {
            reviewStatus: "reviewed",
            items: Object.fromEntries(B27_KEYS.map((k) => [k, { bs: `bs ${k}`, en: `en ${k}` }])),
          },
        }
      : {}),
  };
  return course as unknown as RawCourse;
}

type B27Row = {
  id: string;
  skillId: string | null;
  kind: string;
  orderIndex: number;
  bs: string;
  en: string;
  words: string[];
  audio: B27Voice[];
  reviewStatus: string;
};

async function b27Read(): Promise<B27Row[]> {
  const table = (b27Schema as unknown as { poolItems?: unknown }).poolItems;
  if (!table) throw new Error("schema.ts does not export poolItems");
  const rows = (await handle!.db.select().from(table as never)) as unknown as B27Row[];
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

async function b27Seed(course: RawCourse, manifest: AudioManifest = {}, audioBaseUrl?: string) {
  handle = await createTestDb();
  const result = await seedCourse(handle.db, course, manifest, audioBaseUrl === undefined ? undefined : { audioBaseUrl });
  return result as typeof result & { poolItems?: number };
}

const b27ById = (rows: B27Row[], id: string): B27Row => {
  const r = rows.find((x) => x.id === id);
  if (!r) throw new Error(`no pool row ${id}`);
  return r;
};

describe("B27 pool rows", () => {
  it("B27-AC-1 rows: one row per vocab item, sentence and instruction with id, kind, order_index, texts, review status", async () => {
    const manifest = { "b27-h-hit": b27Entry("hit.mp3", "P1", B27_GORAN) };
    const result = await b27Seed(b27Course({ instructions: true }), manifest);
    const rows = await b27Read();
    const expected: [string, string | null, string, number, string, string, string][] = [
      ["b27-s1-vocab-1", "b27-s1", "word", 1, "kuća", "house", "unreviewed"],
      ["b27-s1-vocab-2", "b27-s1", "word", 2, "pas", "dog", "unreviewed"],
      ["b27-s1-sentence-1", "b27-s1", "sentence", 1, "Imam kuću.", "I have a house.", "unreviewed"],
      ["b27-s2-vocab-1", "b27-s2", "word", 1, "mačka", "cat", "unreviewed"],
      ["b27-s2-vocab-2", "b27-s2", "word", 2, "kuća", "house", "unreviewed"],
      ["b27-s2-sentence-1", "b27-s2", "sentence", 1, "Pas i mačka.", "Dog and cat.", "unreviewed"],
      ["b27-s2-sentence-2", "b27-s2", "sentence", 2, "Kuća.", "House.", "unreviewed"],
      ...B27_KEYS.map((k, i): [string, null, string, number, string, string, string] => [
        `instruction-${k}`,
        null,
        "instruction",
        i + 1,
        `bs ${k}`,
        `en ${k}`,
        "reviewed",
      ]),
    ];
    expect(rows).toHaveLength(expected.length);
    for (const [id, skillId, kind, orderIndex, bs, en, reviewStatus] of expected) {
      const r = b27ById(rows, id);
      expect({ skillId: r.skillId, kind: r.kind, orderIndex: r.orderIndex, bs: r.bs, en: r.en, reviewStatus }).toEqual({
        skillId,
        kind,
        orderIndex,
        bs,
        en,
        reviewStatus,
      });
    }
    expect(result.poolItems).toBe(rows.length);
    for (const k of B27_KEYS) expect(b27ById(rows, `instruction-${k}`).audio).toEqual([]);
  });

  it("B27-AC-1 B27-AC-4 rows: audioHits and audioMisses equal those of the same course without vocab and sentences", async () => {
    const manifest = { "b27-h-hit": b27Entry("hit.mp3", "P1", B27_GORAN) };
    const full = await b27Seed(b27Course({ instructions: true }), manifest);
    await handle?.close();
    const bare = await b27Seed(b27Course({ fields: false }), manifest);
    expect(full.audioHits).toBe(1);
    expect(full.audioMisses).toBe(1);
    expect(full.audioHits).toBe(bare.audioHits);
    expect(full.audioMisses).toBe(bare.audioMisses);
    expect(bare.poolItems).toBe(0);
  });
});

describe("B27 sentence words", () => {
  it("B27-AC-2 words: own-skill word, earlier-skill word, case and trailing ! , own skill first, unknown left out, no repeats", async () => {
    await b27Seed(b27Course());
    const rows = await b27Read();
    // "mačka" is in s2; "Pas!" normalises to "pas" found in the earlier skill s1; "nigdje" nowhere; repeat dropped.
    expect(b27ById(rows, "b27-s2-sentence-1").words).toEqual(["b27-s2-vocab-1", "b27-s1-vocab-2"]);
    // "kuća" is in both s2 and the earlier s1: the own skill wins.
    expect(b27ById(rows, "b27-s2-sentence-2").words).toEqual(["b27-s2-vocab-2"]);
    expect(b27ById(rows, "b27-s1-sentence-1").words).toEqual(["b27-s1-vocab-1"]);
    expect(b27ById(rows, "b27-s1-vocab-1").words).toEqual([]);
  });

  it("B27-AC-2 words: leading and trailing punctuation and spaces are normalised away", async () => {
    await b27Seed(
      b27Course({
        s2Vocab: [
          { bs: "mačka", en: "cat" },
          { bs: "dobar dan", en: "hello" },
        ],
        s2Sentences: [{ bs: "x", en: "x", words: ['  „MAČKA“ ', "...pas?!", "  Dobar   dan! "] }],
      }),
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s2-sentence-1").words).toEqual(["b27-s2-vocab-1", "b27-s1-vocab-2", "b27-s2-vocab-2"]);
  });
});

describe("B27 pool audio", () => {
  const manifest = (): AudioManifest => ({
    g1: b27Entry("g1.mp3", "kuća", B27_GORAN),
    v1: b27Entry("audio-out/v1.mp3", "kuća", B27_VESNA),
    g2: b27Entry("g2.mp3", "kuća", B27_GORAN),
    vp: b27Entry("vp.mp3", "pas", B27_VESNA),
    gp: b27Entry("gp.mp3", "pas", B27_GORAN),
    mc: b27Entry("mc.mp3", "Mačka", B27_GORAN),
    gs: b27Entry("gs.mp3", "Imam kuću.", B27_GORAN),
    vs: b27Entry("vs.mp3", "Imam kuću.", B27_VESNA),
  });
  const course = () =>
    b27Course({
      s1Vocab: [
        { bs: "kuća", en: "house", audioHash: "g1" },
        { bs: "pas", en: "dog" },
      ],
      s1Sentences: [{ bs: "Imam kuću.", en: "I have a house.", words: ["kuća"], audioHash: "vs" }],
      s2Vocab: [{ bs: "mačka", en: "cat" }],
      s2Sentences: [],
    });

  it("B27-AC-3 audio: the audioHash entry first, then the other voice, not the second entry of the first voice (base url)", async () => {
    await b27Seed(course(), manifest(), B27_BASE);
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/g1.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v1.mp3` },
    ]);
    // a sentence with an audioHash of Vesna's entry lists Vesna first, then Goran
    expect(b27ById(rows, "b27-s1-sentence-1").audio).toEqual([
      { voice: B27_VESNA, url: `${B27_BASE}/vs.mp3` },
      { voice: B27_GORAN, url: `${B27_BASE}/gs.mp3` },
    ]);
  });

  it("B27-AC-3 audio: without an audioHash both voices by voice id, the first of each voice", async () => {
    await b27Seed(course(), manifest(), B27_BASE);
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-2").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/gp.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/vp.mp3` },
    ]);
  });

  it("B27-AC-3 audio: without a base url every url is a placeholder, kept placeholders stay", async () => {
    const m = manifest();
    m.v1 = b27Entry("PLACEHOLDER://v1.mp3", "kuća", B27_VESNA);
    await b27Seed(course(), m);
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: "PLACEHOLDER://g1.mp3" },
      { voice: B27_VESNA, url: "PLACEHOLDER://v1.mp3" },
    ]);
    expect(b27ById(rows, "b27-s1-vocab-2").audio).toEqual([
      { voice: B27_GORAN, url: "PLACEHOLDER://gp.mp3" },
      { voice: B27_VESNA, url: "PLACEHOLDER://vp.mp3" },
    ]);
  });

  it("B27-AC-3 audio: an item whose text differs by case from the manifest text gets []", async () => {
    await b27Seed(course(), manifest(), B27_BASE);
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s2-vocab-1").audio).toEqual([]);
  });
});

describe("B27 pool upsert", () => {
  const first = () => b27Course({ instructions: true });

  it("B27-AC-1 upsert: reseeding after a sentence's text, words and the skill's review status changed updates every column and adds no other", async () => {
    await b27Seed(first());
    const before = await b27Read();
    const manifest = { gx: b27Entry("gx.mp3", "Nova rečenica", B27_GORAN) };
    const second = b27Course({
      instructions: true,
      s2Review: "reviewed",
      s2Sentences: [
        { bs: "Nova rečenica", en: "New sentence", words: ["pas"] },
        { bs: "Kuća.", en: "House.", words: ["kuća"] },
      ],
    });
    const result = (await seedCourse(handle!.db, second, manifest, { audioBaseUrl: B27_BASE })) as { poolItems?: number };
    const after = await b27Read();
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
    expect(result.poolItems).toBe(before.length);
    expect(b27ById(after, "b27-s2-sentence-1")).toEqual({
      id: "b27-s2-sentence-1",
      skillId: "b27-s2",
      kind: "sentence",
      orderIndex: 1,
      bs: "Nova rečenica",
      en: "New sentence",
      words: ["b27-s1-vocab-2"],
      audio: [{ voice: B27_GORAN, url: `${B27_BASE}/gx.mp3` }],
      reviewStatus: "reviewed",
    });
    expect(b27ById(before, "b27-s2-sentence-1").reviewStatus).toBe("unreviewed");
    // rows of the other skill and of the instructions are untouched
    for (const id of ["b27-s1-vocab-1", "b27-s1-sentence-1", "instruction-say"]) {
      expect(b27ById(after, id)).toEqual(b27ById(before, id));
    }
  });

  it("B27-AC-1 upsert: seeding a course with one sentence fewer deletes that sentence's row and no other", async () => {
    await b27Seed(first());
    const before = await b27Read();
    const fewer = b27Course({
      instructions: true,
      s2Sentences: [{ bs: "Pas i mačka.", en: "Dog and cat.", words: ["mačka", "Pas!", "nigdje", "mačka"] }],
    });
    const result = (await seedCourse(handle!.db, fewer)) as { poolItems?: number };
    const after = await b27Read();
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id).filter((id) => id !== "b27-s2-sentence-2"));
    expect(result.poolItems).toBe(before.length - 1);
    expect(b27ById(after, "b27-s2-sentence-1")).toEqual(b27ById(before, "b27-s2-sentence-1"));
  });
});

describe("B27 what stays", () => {
  it("B27-AC-4 counts: units, skills, lessons and exercises equal the course's", async () => {
    const result = await b27Seed(b27Course({ instructions: true }));
    expect(result.unitCount).toBe(2);
    expect(result.skillCount).toBe(2);
    expect(result.lessonCount).toBe(2);
    expect(result.exerciseCount).toBe(2);
    const exRows = await handle!.db.select().from(b27Schema.exercises);
    expect(exRows).toHaveLength(2);
  });

  it("B27-AC-4 no sentences: a course without sentences or instructions gets word rows only", async () => {
    const result = await b27Seed(b27Course({ s1Sentences: [], s2Sentences: [] }));
    const rows = await b27Read();
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.kind === "word")).toBe(true);
    expect(result.poolItems).toBe(4);
    expect(result.unitCount).toBe(2);
    expect(result.exerciseCount).toBe(2);
  });
});

describe("B27 review follow-ups", () => {
  it("B27-AC-1 review status: each row's reviewStatus comes from its skill, or from the instructions", async () => {
    for (const instructionsStatus of ["unreviewed", "reviewed"] as const) {
      const course = b27Course({ instructions: true, s2Review: "reviewed" });
      (course as unknown as { instructions: { reviewStatus: string } }).instructions.reviewStatus = instructionsStatus;
      await b27Seed(course);
      const rows = await b27Read();
      for (const id of ["b27-s1-vocab-1", "b27-s1-vocab-2", "b27-s1-sentence-1"]) {
        expect(b27ById(rows, id).reviewStatus).toBe("unreviewed");
      }
      for (const id of ["b27-s2-vocab-1", "b27-s2-vocab-2", "b27-s2-sentence-1", "b27-s2-sentence-2"]) {
        expect(b27ById(rows, id).reviewStatus).toBe("reviewed");
      }
      for (const k of B27_KEYS) expect(b27ById(rows, `instruction-${k}`).reviewStatus).toBe(instructionsStatus);
      await handle?.close();
      handle = undefined;
    }
  });

  it("B27-AC-2 nearest earlier skill: the nearest skill before the sentence's own wins, a later skill's word is left out", async () => {
    const course = b27Course({
      s1Sentences: [{ bs: "Imam kuću.", en: "I have a house.", words: ["mačka", "kuća", "ptica"] }],
    });
    (course as unknown as { units: { skills: unknown[] }[] }).units[1]!.skills.push({
      id: "b27-s3",
      order: 2,
      title: "Skill 3",
      titleEn: "Skill 3 en",
      grammarTip: "tip",
      reviewStatus: "unreviewed",
      lessons: [],
      vocab: [{ bs: "ptica", en: "bird" }],
      sentences: [{ bs: "Kuća i ptica.", en: "House and bird.", words: ["kuća", "ptica", "pas"] }],
    });
    await b27Seed(course);
    const rows = await b27Read();
    // kuća is in s1 and s2 (not s3): from s3 the nearest earlier skill s2 wins, then s3's own ptica, then pas from s1
    expect(b27ById(rows, "b27-s3-sentence-1").words).toEqual(["b27-s2-vocab-2", "b27-s3-vocab-1", "b27-s1-vocab-2"]);
    // mačka (s2) and ptica (s3) are later skills for s1: left out
    expect(b27ById(rows, "b27-s1-sentence-1").words).toEqual(["b27-s1-vocab-1"]);
  });

  it("B27-AC-3 audio parity with B22: the audioHash entry, then every other voice's entries by manifest order, as an exercise gets", async () => {
    const manifest: AudioManifest = {
      "b27-h-hit": b27Entry("g.mp3", "kuća", B27_GORAN),
      v1: b27Entry("v1.mp3", "kuća", B27_VESNA),
      v2: b27Entry("v2.mp3", "kuća", B27_VESNA),
      g2: b27Entry("g2.mp3", "kuća", B27_GORAN),
    };
    const expected = [
      { voice: B27_GORAN, url: `${B27_BASE}/g.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v1.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v2.mp3` },
    ];
    await b27Seed(
      b27Course({ s1Vocab: [{ bs: "kuća", en: "house", audioHash: "b27-h-hit" }, { bs: "pas", en: "dog" }] }),
      manifest,
      B27_BASE,
    );
    const rows = await b27Read();
    const exRows = await handle!.db.select().from(b27Schema.exercises);
    const ex = exRows.find((r) => r.id === "b27-s1-e1")!;
    expect((ex.payload as unknown as { audio?: B27Voice[] }).audio).toEqual(expected);
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual(expected);
  });

  it("B27-AC-2 normalisation by C11's rule: whitespace is part of the edge class, so \"pas! ?\" names pas", async () => {
    await b27Seed(b27Course({ s2Sentences: [{ bs: "x", en: "x", words: ["pas! ?"] }] }));
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s2-sentence-1").words).toEqual(["b27-s1-vocab-2"]);
  });
});

describe("B27 review follow-ups 2", () => {
  it("B27-AC-2 vocab-side normalisation: a vocab bs not in normal form is named by a plain sentence word", async () => {
    await b27Seed(
      b27Course({
        s1Vocab: [{ bs: "Dobar dan!", en: "hello" }],
        s1Sentences: [{ bs: "x", en: "x", words: ["dobar dan"] }],
      }),
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-sentence-1").words).toEqual(["b27-s1-vocab-1"]);
  });

  it("B27-AC-1 instruction order_index follows the fixed key order, not the course's item order", async () => {
    const course = b27Course({ instructions: true });
    const inst = (course as unknown as { instructions: { items: Record<string, { bs: string; en: string }> } }).instructions;
    inst.items = Object.fromEntries([...B27_KEYS].reverse().map((k) => [k, { bs: `bs ${k}`, en: `en ${k}` }]));
    await b27Seed(course);
    const rows = await b27Read();
    B27_KEYS.forEach((k, i) => expect(b27ById(rows, `instruction-${k}`).orderIndex).toBe(i + 1));
  });

  it("B27-AC-3 without an audioHash: the first entry of each voice by voice id, not every entry", async () => {
    const manifest: AudioManifest = {
      v1: b27Entry("v1.mp3", "kuća", B27_VESNA),
      g1: b27Entry("g1.mp3", "kuća", B27_GORAN),
      g2: b27Entry("g2.mp3", "kuća", B27_GORAN),
    };
    await b27Seed(b27Course({ s1Vocab: [{ bs: "kuća", en: "house" }, { bs: "pas", en: "dog" }] }), manifest, B27_BASE);
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/g1.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v1.mp3` },
    ]);
  });

  it("B27-AC-3 dangling audioHash: an audioHash with no manifest entry gets the text's entries, first of each voice", async () => {
    const manifest: AudioManifest = {
      v1: b27Entry("v1.mp3", "kuća", B27_VESNA),
      g1: b27Entry("g1.mp3", "kuća", B27_GORAN),
      g2: b27Entry("g2.mp3", "kuća", B27_GORAN),
    };
    await b27Seed(
      b27Course({ s1Vocab: [{ bs: "kuća", en: "house", audioHash: "b27-nope" }, { bs: "pas", en: "dog" }] }),
      manifest,
      B27_BASE,
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/g1.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v1.mp3` },
    ]);
  });

  it("B27-AC-2 first match in its own skill: two vocab items equal after normalisation resolve to the first", async () => {
    await b27Seed(
      b27Course({
        s1Vocab: [{ bs: "Pas", en: "dog" }, { bs: "pas!", en: "dog 2" }],
        s1Sentences: [{ bs: "x", en: "x", words: ["pas"] }],
      }),
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-sentence-1").words).toEqual(["b27-s1-vocab-1"]);
  });
});

describe("B27 review follow-ups 3", () => {
  it("B27-AC-3 other voices are matched on the item's bs, not on the audioHash entry's text", async () => {
    const manifest: AudioManifest = {
      "b27-goran-old": b27Entry("go.mp3", "kuca", B27_GORAN),
      "b27-vesna-old": b27Entry("vo.mp3", "kuca", B27_VESNA),
      "b27-vesna-new": b27Entry("vn.mp3", "kuća", B27_VESNA),
    };
    await b27Seed(
      b27Course({ s1Vocab: [{ bs: "kuća", en: "house", audioHash: "b27-goran-old" }, { bs: "pas", en: "dog" }] }),
      manifest,
      B27_BASE,
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/go.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/vn.mp3` },
    ]);
  });

  it("B27-AC-2 normalisation strips every edge character . , ! ? ; : … \" ' „ “ ” and whitespace", async () => {
    await b27Seed(
      b27Course({ s2Sentences: [{ bs: "x", en: "x", words: ['\'…"pas";', ",kuća:", "'mačka'”", " „kuća“ ", "pas…"] }] }),
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s2-sentence-1").words).toEqual([
      "b27-s1-vocab-2",
      "b27-s2-vocab-2",
      "b27-s2-vocab-1",
    ]);
  });

  it("B27-AC-3 with an audioHash the other voices follow voice id order, not manifest order", async () => {
    const alma = "bs-BA-AlmaNeural";
    const manifest: AudioManifest = {
      "b27-hash-g": b27Entry("g.mp3", "kuća", B27_GORAN),
      "b27-v": b27Entry("v.mp3", "kuća", B27_VESNA),
      "b27-a": b27Entry("a.mp3", "kuća", alma),
    };
    await b27Seed(
      b27Course({ s1Vocab: [{ bs: "kuća", en: "house", audioHash: "b27-hash-g" }, { bs: "pas", en: "dog" }] }),
      manifest,
      B27_BASE,
    );
    const rows = await b27Read();
    expect(b27ById(rows, "b27-s1-vocab-1").audio).toEqual([
      { voice: B27_GORAN, url: `${B27_BASE}/g.mp3` },
      { voice: alma, url: `${B27_BASE}/a.mp3` },
      { voice: B27_VESNA, url: `${B27_BASE}/v.mp3` },
    ]);
  });
});
