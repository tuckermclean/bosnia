import { describe, it, expect, afterEach } from "vitest";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { exercises } from "../src/db/schema.js";
import { seedCourse, type AudioManifest, type RawCourse, type RawExercise } from "../scripts/seed-course.js";

let handle: DbHandle | undefined;

afterEach(async () => {
  await handle?.close();
  handle = undefined;
});

const VESNA = "bs-BA-VesnaNeural";
const GORAN = "bs-BA-GoranNeural";
const BASE = "https://audio.example.test/audio";

type WordAudio = { text: string; audio: { voice: string; url: string }[] }[];
type Payload = { wordAudio?: WordAudio; audio?: { voice: string; url: string }[]; audioUrl?: string };

const entry = (url: string, text: string, voice: string) => ({ url, text, voice });

// Each text in both voices; the Vesna entry comes first in manifest order, so the voice-id order (Goran first) is a real sort.
function twoVoices(hash: string, text: string): AudioManifest {
  return {
    [`${hash}-v`]: entry(`${hash}-v.mp3`, text, VESNA),
    [`${hash}-g`]: entry(`${hash}-g.mp3`, text, GORAN),
  };
}
const voicesOf = (hash: string, base: string = BASE) => [
  { voice: GORAN, url: `${base}/${hash}-g.mp3` },
  { voice: VESNA, url: `${base}/${hash}-v.mp3` },
];

const baseManifest: AudioManifest = {
  ...twoVoices("zdravo", "zdravo"),
  ...twoVoices("hvala", "hvala"),
  ...twoVoices("dobro", "dobro"),
  ...twoVoices("vece", "veče"),
  ...twoVoices("dobrovece", "dobro veče"),
  ...twoVoices("kako", "Kako si"),
  ...twoVoices("cat", "mačka"),
  ...twoVoices("dog", "pas"),
};

function course(list: RawExercise[]): RawCourse {
  return {
    language: "bs",
    units: [
      {
        id: "b23-u1",
        level: "A1",
        order: 1,
        title: "Unit",
        titleEn: "Unit en",
        theme: "t",
        skills: [
          {
            id: "b23-s1",
            order: 1,
            title: "Skill",
            titleEn: "Skill en",
            grammarTip: "tip",
            reviewStatus: "unreviewed",
            lessons: [{ id: "b23-s1-l1", order: 1, title: "Lesson", exercises: list }],
          },
        ],
      },
    ],
  };
}

async function seed(list: RawExercise[], manifest: AudioManifest, audioBaseUrl?: string) {
  handle = await createTestDb();
  const { db } = handle;
  const result = await seedCourse(db, course(list), manifest, audioBaseUrl === undefined ? undefined : { audioBaseUrl });
  const rows = await db.select().from(exercises);
  const payloadOf = (id: string): Payload => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(`exercise ${id} not found`);
    return row.payload as unknown as Payload;
  };
  return { payloadOf, result };
}

describe("B23 seed word audio", () => {
  it("B23-AC-1 B23-AC-2 multiple choice en->bs: items for the choices with entries in choice order, two voices by voice id, none for a choice without an entry, none duplicating the answer", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "mc1",
          type: "multiple_choice",
          prompt: "Hello",
          translationDirection: "en->bs",
          answer: "zdravo",
          choices: ["zdravo", "hvala", "molim"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("mc1").wordAudio).toEqual([
      { text: "zdravo", audio: voicesOf("zdravo") },
      { text: "hvala", audio: voicesOf("hvala") },
    ]);
  });

  it("B23-AC-1 multiple choice bs->en: an item for the prompt and none for any choice, even one equal to a manifest text", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "mc2",
          type: "multiple_choice",
          prompt: "mačka",
          translationDirection: "bs->en",
          answer: "cat",
          choices: ["cat", "dog", "pas"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("mc2").wordAudio).toEqual([{ text: "mačka", audio: voicesOf("cat") }]);
  });

  it("B23-AC-1 multiple choice: the prompt comes first, then the choices, one item per distinct string", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "mc3",
          type: "multiple_choice",
          prompt: "hvala",
          answer: "zdravo",
          choices: ["zdravo", "hvala", "dobro"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("mc3").wordAudio).toEqual([
      { text: "hvala", audio: voicesOf("hvala") },
      { text: "zdravo", audio: voicesOf("zdravo") },
      { text: "dobro", audio: voicesOf("dobro") },
    ]);
  });

  it("B23-AC-1 word bank: items for each tile with an entry, then the answer, in that order; a tile without an entry has none", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "wb1",
          type: "word_bank",
          prompt: "Good evening",
          answer: "dobro veče",
          choices: ["dobro", "veče", "noć"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("wb1").wordAudio).toEqual([
      { text: "dobro", audio: voicesOf("dobro") },
      { text: "veče", audio: voicesOf("vece") },
      { text: "dobro veče", audio: voicesOf("dobrovece") },
    ]);
  });

  it("B23-AC-1 match pairs: an item for each pair's bs with an entry and none for any en, even one equal to a manifest text", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "mp1",
          type: "match_pairs",
          prompt: "Match",
          pairs: [
            { bs: "zdravo", en: "hvala" },
            { bs: "nepoznato", en: "pas" },
            { bs: "hvala", en: "thanks" },
          ],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("mp1").wordAudio).toEqual([
      { text: "zdravo", audio: voicesOf("zdravo") },
      { text: "hvala", audio: voicesOf("hvala") },
    ]);
  });

  it("B23-AC-3 exact text: a string differing only in case or by a trailing ? gets no item", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "ex1",
          type: "multiple_choice",
          prompt: "Hello",
          translationDirection: "en->bs",
          answer: "zdravo",
          choices: ["Zdravo", "hvala?", "zdravo"],
        },
        {
          id: "ex2",
          type: "multiple_choice",
          prompt: "Kako si?",
          translationDirection: "en->bs",
          answer: "Zdravo",
          choices: ["Zdravo", "hvala?"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("ex1").wordAudio).toEqual([{ text: "zdravo", audio: voicesOf("zdravo") }]);
    expect(payloadOf("ex2")).not.toHaveProperty("wordAudio");
  });

  it("B23-AC-2 placeholders with a base: a PLACEHOLDER:// Goran entry keeps its URL in the list", async () => {
    const manifest: AudioManifest = {
      zv: entry("zv.mp3", "zdravo", VESNA),
      zg: entry("PLACEHOLDER://zg.mp3", "zdravo", GORAN),
    };
    const { payloadOf } = await seed(
      [{ id: "ph1", type: "multiple_choice", prompt: "Hello", translationDirection: "en->bs", answer: "zdravo", choices: ["zdravo", "x"] }],
      manifest,
      BASE,
    );
    expect(payloadOf("ph1").wordAudio).toEqual([
      {
        text: "zdravo",
        audio: [
          { voice: GORAN, url: "PLACEHOLDER://zg.mp3" },
          { voice: VESNA, url: `${BASE}/zv.mp3` },
        ],
      },
    ]);
  });

  it("B23-AC-2 placeholders without a base: the placeholder is kept and the file-name entries are placeholders too", async () => {
    const manifest: AudioManifest = {
      zv: entry("zv.mp3", "zdravo", VESNA),
      zg: entry("PLACEHOLDER://zg.mp3", "zdravo", GORAN),
    };
    const { payloadOf } = await seed(
      [{ id: "ph2", type: "match_pairs", prompt: "Match", pairs: [{ bs: "zdravo", en: "hello" }] }],
      manifest,
    );
    expect(payloadOf("ph2").wordAudio).toEqual([
      {
        text: "zdravo",
        audio: [
          { voice: GORAN, url: "PLACEHOLDER://zg.mp3" },
          { voice: VESNA, url: "PLACEHOLDER://zv.mp3" },
        ],
      },
    ]);
  });

  it("B23-AC-2 one entry per voice: a voice with two entries for a text keeps the first in manifest order", async () => {
    const manifest: AudioManifest = {
      zv1: entry("zv1.mp3", "zdravo", VESNA),
      zg: entry("zg.mp3", "zdravo", GORAN),
      zv2: entry("zv2.mp3", "zdravo", VESNA),
    };
    const { payloadOf } = await seed(
      [{ id: "dv1", type: "multiple_choice", prompt: "Hello", translationDirection: "en->bs", answer: "zdravo", choices: ["zdravo", "x"] }],
      manifest,
      BASE,
    );
    expect(payloadOf("dv1").wordAudio).toEqual([
      {
        text: "zdravo",
        audio: [
          { voice: GORAN, url: `${BASE}/zg.mp3` },
          { voice: VESNA, url: `${BASE}/zv1.mp3` },
        ],
      },
    ]);
  });

  it("B23-AC-3 no match: a multiple-choice exercise with no matched string has no wordAudio", async () => {
    const { payloadOf } = await seed(
      [
        {
          id: "nm1",
          type: "multiple_choice",
          prompt: "What is this?",
          translationDirection: "en->bs",
          answer: "nepoznato",
          choices: ["nepoznato", "nista", "ništa"],
        },
      ],
      baseManifest,
      BASE,
    );
    expect(payloadOf("nm1")).not.toHaveProperty("wordAudio");
    expect(payloadOf("nm1").wordAudio).toBeUndefined();
  });

  it("B23-AC-4 other types and counts: listen_choose and speak get no wordAudio and keep audioUrl and audio; counts are one per audioHash", async () => {
    const { payloadOf, result } = await seed(
      [
        { id: "lc1", type: "listen_choose", prompt: "Listen", answer: "zdravo", choices: ["zdravo", "hvala"], audioHash: "zdravo-v" },
        { id: "sp1", type: "speak", prompt: "Say", targetPhrase: "hvala", answer: "hvala", audioHash: "hvala-g" },
        { id: "lc2", type: "listen_choose", prompt: "Listen", answer: "zdravo", choices: ["zdravo", "hvala"], audioHash: "missing" },
        { id: "mc9", type: "multiple_choice", prompt: "Hi", translationDirection: "en->bs", answer: "zdravo", choices: ["zdravo", "hvala"] },
      ],
      baseManifest,
      BASE,
    );
    const lc1 = payloadOf("lc1");
    expect(lc1).not.toHaveProperty("wordAudio");
    expect(lc1.audioUrl).toBe(`${BASE}/zdravo-v.mp3`);
    expect(lc1.audio).toEqual([
      { voice: VESNA, url: `${BASE}/zdravo-v.mp3` },
      { voice: GORAN, url: `${BASE}/zdravo-g.mp3` },
    ]);
    const sp1 = payloadOf("sp1");
    expect(sp1).not.toHaveProperty("wordAudio");
    expect(sp1.audioUrl).toBe(`${BASE}/hvala-g.mp3`);
    expect(sp1.audio).toEqual([
      { voice: GORAN, url: `${BASE}/hvala-g.mp3` },
      { voice: VESNA, url: `${BASE}/hvala-v.mp3` },
    ]);
    expect(payloadOf("lc2")).not.toHaveProperty("wordAudio");
    expect(payloadOf("lc2").audio).toBeUndefined();
    // The multiple-choice exercise has no audioHash: it gets word audio but is no hit or miss.
    expect(payloadOf("mc9").wordAudio).toHaveLength(2);
    expect(result.audioHits).toBe(2);
    expect(result.audioMisses).toBe(1);
  });
});
