import { describe, it, expect } from "vitest";

// The module is loaded lazily so that, before it exists, each settings case fails on its own line.
type Env = Record<string, string | undefined>;
const SETTINGS_MODULE = "../src/learning-settings.js";
async function loadSettings(env: Env) {
  const mod = (await import(/* @vite-ignore */ SETTINGS_MODULE)) as {
    loadLearningSettings: (env: Env) => Record<string, unknown>;
  };
  return mod.loadLearningSettings(env);
}

describe("settings", () => {
  it("B28-AC-6: no variables give the defaults", async () => {
    const s = await loadSettings({});
    expect(s.sessionLength).toBe(12);
    expect(s.reviewShare).toBe(0.25);
    expect(s.newItems).toBe(4);
    expect(s.completeSessions).toBe(2);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 1, 3, 7, 16]);
    expect(["fixed", "sessions"]).toContain(s.lessonMode);
  });

  it("B28-AC-6: each variable is read", async () => {
    const s = await loadSettings({
      LESSON_MODE: "sessions",
      SESSION_LENGTH: "20",
      SESSION_REVIEW_SHARE: "0.5",
      SESSION_NEW_ITEMS: "7",
      SKILL_COMPLETE_SESSIONS: "5",
      MEMORY_SCHEME: "leitner",
      LEITNER_INTERVALS_DAYS: "0,2,4,8,30",
    });
    expect(s.lessonMode).toBe("sessions");
    expect(s.sessionLength).toBe(20);
    expect(s.reviewShare).toBe(0.5);
    expect(s.newItems).toBe(7);
    expect(s.completeSessions).toBe(5);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 2, 4, 8, 30]);
    expect((await loadSettings({ LESSON_MODE: "fixed" })).lessonMode).toBe("fixed");
  });

  it("B28-AC-6: the ends of every range are accepted", async () => {
    const lo = await loadSettings({
      SESSION_LENGTH: "4",
      SESSION_REVIEW_SHARE: "0",
      SESSION_NEW_ITEMS: "1",
      SKILL_COMPLETE_SESSIONS: "1",
    });
    expect([lo.sessionLength, lo.reviewShare, lo.newItems, lo.completeSessions]).toEqual([4, 0, 1, 1]);
    const hi = await loadSettings({
      SESSION_LENGTH: "30",
      SESSION_REVIEW_SHARE: "1",
      SESSION_NEW_ITEMS: "10",
      SKILL_COMPLETE_SESSIONS: "10",
    });
    expect([hi.sessionLength, hi.reviewShare, hi.newItems, hi.completeSessions]).toEqual([30, 1, 10, 10]);
  });

  it("B28-AC-6: an empty value takes the default", async () => {
    const s = await loadSettings({
      SESSION_LENGTH: "",
      SESSION_REVIEW_SHARE: "",
      SESSION_NEW_ITEMS: "",
      SKILL_COMPLETE_SESSIONS: "",
      MEMORY_SCHEME: "",
      LEITNER_INTERVALS_DAYS: "",
      LESSON_MODE: "",
    });
    expect(s.sessionLength).toBe(12);
    expect(s.reviewShare).toBe(0.25);
    expect(s.newItems).toBe(4);
    expect(s.completeSessions).toBe(2);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 1, 3, 7, 16]);
    expect(["fixed", "sessions"]).toContain(s.lessonMode);
  });

  const invalid: [string, string][] = [
    ["SESSION_LENGTH", "3"],
    ["SESSION_LENGTH", "12.5"],
    ["LESSON_MODE", "adaptive"],
    ["SESSION_REVIEW_SHARE", "2"],
    ["SESSION_REVIEW_SHARE", "NaN"],
    ["MEMORY_SCHEME", "fsrs"],
    ["LEITNER_INTERVALS_DAYS", "0,1,3,7"],
    ["LEITNER_INTERVALS_DAYS", "0,1,-3,7,16"],
  ];
  for (const [name, value] of invalid) {
    it(`B28-AC-6: ${name}=${value} throws an error naming the variable`, async () => {
      await expect(loadSettings({ [name]: value })).rejects.toThrow(name);
    });
  }
});

// ───────────────────────── Templates (slice S2) ─────────────────────────
// In-memory fixture, no database. The module is loaded lazily, like the settings module above.
type Audio = { voice: string; url: string };
type Item = {
  id: string;
  skillId: string | null;
  kind: "word" | "sentence" | "instruction";
  orderIndex: number;
  bs: string;
  en: string;
  words: string[];
  audio: Audio[];
  reviewStatus: string;
};
type Ctx = { skill: Item[]; previous: Item[]; next: Item[]; instructions: Item[] };
type Payload = {
  prompt: string;
  promptEn?: string;
  translationDirection?: string;
  answer?: string;
  choices?: string[];
  pairs?: { bs: string; en: string }[];
  targetPhrase?: string;
  audio?: Audio[];
  audioUrl?: string;
  wordAudio?: { text: string; audio: Audio[] }[];
};
type Built = {
  kind: string;
  type: string;
  tier: number;
  role: string;
  itemIds: string[];
  sourceIds: string[];
  payload: Payload;
} | null;
type Rng = () => number;
type Templates = {
  KINDS: { kind: string; type: string; translationDirection?: string; tier: number; role: string; key: string }[];
  kindsFor: (item: Item, ctx: Ctx) => string[];
  buildExercise: (kind: string, items: Item | Item[], ctx: Ctx, rng: Rng) => Built;
  createRng: (seed: number) => Rng;
  shuffle: <T>(list: T[], rng: Rng) => T[];
};
const TEMPLATES_MODULE = "../src/services/exercise-templates.js";
async function tpl(): Promise<Templates> {
  return (await import(/* @vite-ignore */ TEMPLATES_MODULE)) as Templates;
}

function mk(id: string, skillId: string | null, kind: Item["kind"], bs: string, en: string, audio: Audio[] = [], order = 0): Item {
  return { id, skillId, kind, orderIndex: order, bs, en, words: kind === "sentence" ? bs.split(" ") : [], audio, reviewStatus: "unreviewed" };
}
const rec = (name: string): Audio => ({ voice: "v1", url: `https://audio.test/${name}.mp3` });
const placeholder = (name: string): Audio => ({ voice: "v1", url: `placeholder://${name}` });

const A_W1 = mk("a-w1", "sk-a", "word", "zdravo", "hello", [rec("zdravo")], 1);
const A_W2 = mk("a-w2", "sk-a", "word", "hvala", "thanks", [], 2);
const A_S1 = mk("a-s1", "sk-a", "sentence", "Kako si?", "How are you?", [rec("kako")], 3);
const B_W1 = mk("b-w1", "sk-b", "word", "kruh", "bread", [rec("kruh")], 1);
const B_W2 = mk("b-w2", "sk-b", "word", "voda", "water", [placeholder("voda"), rec("voda")], 2);
const B_W3 = mk("b-w3", "sk-b", "word", "mlijeko", "milk", [], 3);
const B_W4 = mk("b-w4", "sk-b", "word", "sir", "cheese", [{ voice: "v1", url: "http://audio.test/sir.mp3" }], 4);
const B_S1 = mk("b-s1", "sk-b", "sentence", "Ja pijem hladnu vodu.", "I drink cold water.", [placeholder("s1"), rec("s1")], 5);
const B_S2 = mk("b-s2", "sk-b", "sentence", "On jede svjež hljeb i sir.", "He eats fresh bread and cheese.", [rec("s2")], 6);
const B_S3 = mk("b-s3", "sk-b", "sentence", "Gdje je moja torba?", "Where is my bag?", [], 7);
const C_W1 = mk("c-w1", "sk-c", "word", "doviđenja", "goodbye", [rec("dovidjenja")], 1);
const C_S1 = mk("c-s1", "sk-c", "sentence", "Vidimo se sutra", "See you tomorrow", [rec("vidimo")], 2);

// Two units: unit 1 (order 1) has skills A then B, unit 2 (order 2) has skill C.
const COURSE: { skillId: string; items: Item[] }[] = [
  { skillId: "sk-a", items: [A_W1, A_W2, A_S1] },
  { skillId: "sk-b", items: [B_W1, B_W2, B_W3, B_W4, B_S1, B_S2, B_S3] },
  { skillId: "sk-c", items: [C_W1, C_S1] },
];
const ALL_ITEMS = COURSE.flatMap((s) => s.items);

const INSTRUCTION_TABLE: [string, string, string][] = [
  ["translate", "Prevedi", "Translate"],
  ["translate_sentence", "Prevedi rečenicu", "Translate the sentence"],
  ["choose_word", "Odaberi bosansku riječ", "Choose the Bosnian word"],
  ["listen", "Slušaj i odaberi", "Listen and choose"],
  ["match", "Spoji parove", "Match the pairs"],
  ["build", "Složi rečenicu", "Build the sentence"],
  ["say", "Reci to", "Say it"],
];
const INSTRUCTIONS: Item[] = INSTRUCTION_TABLE.map(([key, bs, en], i) => mk(`instruction-${key}`, null, "instruction", bs, en, [], i));
const FALLBACK: Record<string, string> = {
  translate: "Translate",
  translate_sentence: "Translate the sentence",
  choose_word: "Choose the Bosnian word",
  listen: "Listen and choose",
  match: "Match the pairs",
  build: "Build the sentence",
  say: "Say it",
};

function ctxFor(skillId: string, withInstructions = true): Ctx {
  const i = COURSE.findIndex((s) => s.skillId === skillId);
  return {
    skill: COURSE[i]?.items ?? [],
    previous: COURSE[i - 1]?.items ?? [],
    next: COURSE[i + 1]?.items ?? [],
    instructions: withInstructions ? INSTRUCTIONS : [],
  };
}
function ctxOf(skill: Item[], previous: Item[] = [], next: Item[] = [], instructions: Item[] = INSTRUCTIONS): Ctx {
  return { skill, previous, next, instructions };
}
const ctxItems = (c: Ctx) => [...c.skill, ...c.previous, ...c.next];
const isPlayable = (a: Audio) => /^https?:\/\//.test(a.url);
const firstUrl = (it: Item) => it.audio.find(isPlayable)?.url;
const tokensOf = (s: string) => s.split(" ").filter((t) => t !== "");
const norm = (s: string) => s.trim().toLowerCase();

// Expected table (spec: Kinds).
const TABLE = [
  { kind: "word_meaning", type: "multiple_choice", translationDirection: "bs->en", tier: 1, role: "recognition", key: "translate" },
  { kind: "word_listen", type: "listen_choose", tier: 1, role: "recognition", key: "listen" },
  { kind: "match", type: "match_pairs", tier: 2, role: "recognition", key: "match" },
  { kind: "word_produce", type: "multiple_choice", translationDirection: "en->bs", tier: 2, role: "production", key: "choose_word" },
  { kind: "word_say", type: "speak", tier: 2, role: "production", key: "say" },
  { kind: "sentence_meaning", type: "multiple_choice", translationDirection: "bs->en", tier: 3, role: "recognition", key: "translate_sentence" },
  { kind: "sentence_listen", type: "listen_choose", tier: 3, role: "recognition", key: "listen" },
  { kind: "sentence_build", type: "word_bank", translationDirection: "en->bs", tier: 4, role: "production", key: "build" },
  { kind: "sentence_say", type: "speak", tier: 4, role: "production", key: "say" },
];
const WORD_KINDS = ["word_meaning", "word_listen", "word_produce", "word_say"];
const SENTENCE_KINDS = ["sentence_meaning", "sentence_listen", "sentence_build", "sentence_say"];

async function build(kind: string, items: Item | Item[], ctx: Ctx, seed = 1) {
  const t = await tpl();
  return t.buildExercise(kind, items, ctx, t.createRng(seed));
}
async function mustBuild(kind: string, items: Item | Item[], ctx: Ctx, seed = 1) {
  const r = await build(kind, items, ctx, seed);
  expect(r, `${kind} builds`).not.toBeNull();
  return r as NonNullable<Built>;
}
const once = (list: string[] | undefined, v: string) => (list ?? []).filter((x) => x === v).length;

describe("kinds table", () => {
  it("B28-AC-1: KINDS lists the nine kinds in table order with type, direction, tier, role and key", async () => {
    const t = await tpl();
    expect(t.KINDS).toEqual(TABLE);
  });

  it("B28-AC-1: kindsFor gives a word the word kinds and a sentence the sentence kinds, in table order, never match", async () => {
    const t = await tpl();
    expect(t.kindsFor(B_W1, ctxFor("sk-b"))).toEqual(WORD_KINDS);
    expect(t.kindsFor(B_S1, ctxFor("sk-b"))).toEqual(SENTENCE_KINDS);
    expect(t.kindsFor(B_W1, ctxFor("sk-b"))).not.toContain("match");
  });
});

describe("each kind", () => {
  it("B28-AC-1: word_meaning is multiple_choice bs->en, tier 1, recognition, with the answer once among its choices", async () => {
    const r = await mustBuild("word_meaning", B_W1, ctxFor("sk-b"));
    expect([r.kind, r.type, r.tier, r.role, r.itemIds]).toEqual(["word_meaning", "multiple_choice", 1, "recognition", ["b-w1"]]);
    expect(r.payload.translationDirection).toBe("bs->en");
    expect(r.payload.answer).toBe("bread");
    expect(once(r.payload.choices, "bread")).toBe(1);
    expect([...(r.payload.choices ?? [])].sort()).toEqual(["bread", "cheese", "milk", "water"]);
  });

  it("B28-AC-1: word_produce is multiple_choice en->bs, tier 2, production, answer the bs", async () => {
    const r = await mustBuild("word_produce", B_W1, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["multiple_choice", 2, "production", ["b-w1"]]);
    expect(r.payload.translationDirection).toBe("en->bs");
    expect(r.payload.answer).toBe("kruh");
    expect(once(r.payload.choices, "kruh")).toBe(1);
    expect([...(r.payload.choices ?? [])].sort()).toEqual(["kruh", "mlijeko", "sir", "voda"]);
  });

  it("B28-AC-1: word_listen is listen_choose, tier 1, with targetPhrase, answer, audio and audioUrl", async () => {
    const r = await mustBuild("word_listen", B_W1, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["listen_choose", 1, "recognition", ["b-w1"]]);
    expect(r.payload.targetPhrase).toBe("kruh");
    expect(r.payload.answer).toBe("bread");
    expect(once(r.payload.choices, "bread")).toBe(1);
    expect([...(r.payload.choices ?? [])].sort()).toEqual(["bread", "cheese", "milk", "water"]);
    expect(r.payload.audio).toEqual(B_W1.audio);
    expect(r.payload.audioUrl).toBe("https://audio.test/kruh.mp3");
  });

  it("B28-AC-1: audioUrl is the first playable url when the first entry is a placeholder, and http:// is playable", async () => {
    const r = await mustBuild("word_listen", B_W2, ctxFor("sk-b"));
    expect(r.payload.audio).toEqual(B_W2.audio);
    expect(r.payload.audioUrl).toBe("https://audio.test/voda.mp3");
    const h = await mustBuild("word_listen", B_W4, ctxFor("sk-b"));
    expect(h.payload.audioUrl).toBe("http://audio.test/sir.mp3");
    const s = await mustBuild("sentence_say", B_S1, ctxFor("sk-b"));
    expect(s.payload.audio).toEqual(B_S1.audio);
    expect(s.payload.audioUrl).toBe("https://audio.test/s1.mp3");
  });

  it("B28-AC-1: word_say is speak, tier 2, production, with targetPhrase, audio and audioUrl; no recording leaves audioUrl absent", async () => {
    const r = await mustBuild("word_say", B_W1, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["speak", 2, "production", ["b-w1"]]);
    expect(r.payload.targetPhrase).toBe("kruh");
    expect(r.payload.audio).toEqual(B_W1.audio);
    expect(r.payload.audioUrl).toBe("https://audio.test/kruh.mp3");
    const n = await mustBuild("word_say", B_W3, ctxFor("sk-b"));
    expect(n.payload.audioUrl).toBeUndefined();
  });

  it("B28-AC-1: sentence_meaning is multiple_choice bs->en, tier 3, answer among the sentences' en, the third distractor from the previous skill", async () => {
    const r = await mustBuild("sentence_meaning", B_S1, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["multiple_choice", 3, "recognition", ["b-s1"]]);
    expect(r.payload.translationDirection).toBe("bs->en");
    expect(r.payload.answer).toBe("I drink cold water.");
    expect(once(r.payload.choices, "I drink cold water.")).toBe(1);
    expect([...(r.payload.choices ?? [])].sort()).toEqual(
      ["He eats fresh bread and cheese.", "How are you?", "I drink cold water.", "Where is my bag?"].sort(),
    );
  });

  it("B28-AC-1: sentence_listen is listen_choose, tier 3, with the sentence's audio", async () => {
    const r = await mustBuild("sentence_listen", B_S2, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["listen_choose", 3, "recognition", ["b-s2"]]);
    expect(r.payload.targetPhrase).toBe("On jede svjež hljeb i sir.");
    expect(r.payload.answer).toBe("He eats fresh bread and cheese.");
    expect(once(r.payload.choices, "He eats fresh bread and cheese.")).toBe(1);
    expect(r.payload.audio).toEqual(B_S2.audio);
    expect(r.payload.audioUrl).toBe("https://audio.test/s2.mp3");
  });

  it("B28-AC-1: sentence_say is speak, tier 4, production", async () => {
    const r = await mustBuild("sentence_say", B_S2, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["speak", 4, "production", ["b-s2"]]);
    expect(r.payload.targetPhrase).toBe("On jede svjež hljeb i sir.");
    expect(r.payload.audio).toEqual(B_S2.audio);
  });

  it("B28-AC-1: a kind built for the other item kind, or a word kind for a sentence, is not built", async () => {
    expect(await build("sentence_say", B_W1, ctxFor("sk-b"))).toBeNull();
    expect(await build("word_say", B_S1, ctxFor("sk-b"))).toBeNull();
  });
});

describe("match", () => {
  const four = [B_W1, B_W2, B_W3, B_W4];
  it("B28-AC-1: match_pairs is tier 2, recognition, four pairs in the order given, four ids", async () => {
    const r = await mustBuild("match", four, ctxFor("sk-b"));
    expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["match_pairs", 2, "recognition", ["b-w1", "b-w2", "b-w3", "b-w4"]]);
    expect(r.payload.pairs).toEqual([
      { bs: "kruh", en: "bread" },
      { bs: "voda", en: "water" },
      { bs: "mlijeko", en: "milk" },
      { bs: "sir", en: "cheese" },
    ]);
    const rev = await mustBuild("match", [...four].reverse(), ctxFor("sk-b"));
    expect(rev.payload.pairs?.map((p) => p.bs)).toEqual(["sir", "mlijeko", "voda", "kruh"]);
  });

  it("B28-AC-1: two words sharing a bs ignoring case give null", async () => {
    const dup = { ...B_W2, bs: "Kruh" };
    expect(await build("match", [B_W1, dup, B_W3, B_W4], ctxFor("sk-b"))).toBeNull();
  });

  it("B28-AC-1: two words sharing an en ignoring case give null", async () => {
    const dup = { ...B_W3, en: "BREAD" };
    expect(await build("match", [B_W1, B_W2, dup, B_W4], ctxFor("sk-b"))).toBeNull();
  });

  it("B28-AC-1: match and speak draw nothing from the rng", async () => {
    const t = await tpl();
    let n = 0;
    const rng = () => (n++, 0.5);
    t.buildExercise("match", four, ctxFor("sk-b"), rng);
    t.buildExercise("word_say", B_W1, ctxFor("sk-b"), rng);
    t.buildExercise("sentence_say", B_S1, ctxFor("sk-b"), rng);
    expect(n).toBe(0);
  });
});

describe("prompts", () => {
  const TEXT_OF: Record<string, (it: Item) => string> = {
    word_meaning: (it) => it.bs,
    sentence_meaning: (it) => it.bs,
    word_produce: (it) => it.en,
    sentence_build: (it) => it.en,
  };
  const ITEM_FOR: Record<string, Item> = {
    word_meaning: B_W1,
    word_listen: B_W1,
    word_produce: B_W1,
    word_say: B_W1,
    sentence_meaning: B_S1,
    sentence_listen: B_S1,
    sentence_build: B_S1,
    sentence_say: B_S1,
  };
  const KEY_OF = Object.fromEntries(TABLE.map((r) => [r.kind, r.key]));

  for (const kind of Object.keys(ITEM_FOR)) {
    it(`B28-AC-2: ${kind} with the instructions: prompt is the instruction bs and promptEn its en, with the item's text where the kind shows one`, async () => {
      const item = ITEM_FOR[kind] as Item;
      const key = KEY_OF[kind] as string;
      const ins = INSTRUCTIONS.find((i) => i.id === `instruction-${key}`) as Item;
      const r = await mustBuild(kind, item, ctxFor("sk-b"));
      const show = TEXT_OF[kind]?.(item);
      expect(r.payload.prompt).toBe(show === undefined ? ins.bs : `${ins.bs}: ${show}`);
      expect(r.payload.promptEn).toBe(show === undefined ? ins.en : `${ins.en}: ${show}`);
    });

    it(`B28-AC-2: ${kind} without the instructions: prompt is the English fallback and promptEn is omitted`, async () => {
      const item = ITEM_FOR[kind] as Item;
      const r = await mustBuild(kind, item, ctxFor("sk-b", false));
      const show = TEXT_OF[kind]?.(item);
      const key = KEY_OF[kind] as string;
      const fb = FALLBACK[key];
      expect(r.payload.prompt).toBe(show === undefined ? fb : `${fb}: ${show}`);
      expect(r.payload.promptEn).toBeUndefined();
    });
  }

  it("B28-AC-2: match shows no text, with or without the instructions", async () => {
    const four = [B_W1, B_W2, B_W3, B_W4];
    const w = await mustBuild("match", four, ctxFor("sk-b"));
    expect(w.payload.prompt).toBe("Spoji parove");
    expect(w.payload.promptEn).toBe("Match the pairs");
    const wo = await mustBuild("match", four, ctxFor("sk-b", false));
    expect(wo.payload.prompt).toBe("Match the pairs");
    expect(wo.payload.promptEn).toBeUndefined();
  });

  it("B28-AC-2: the specific example prompts read as the spec writes them", async () => {
    expect((await mustBuild("word_meaning", B_W1, ctxFor("sk-b"))).payload.prompt).toBe("Prevedi: kruh");
    expect((await mustBuild("word_produce", B_W1, ctxFor("sk-b"))).payload.promptEn).toBe("Choose the Bosnian word: bread");
    expect((await mustBuild("sentence_build", B_S1, ctxFor("sk-b", false))).payload.prompt).toBe("Build the sentence: I drink cold water.");
  });
});

describe("distractors", () => {
  const x = mk("x", "s", "word", "pas", "dog", [], 1);
  const y = mk("y", "s", "word", "ptica", "bird", [], 2);
  const p1 = mk("p1", "sp", "word", "mačka", "cat", [], 1);
  const p2 = mk("p2", "sp", "word", "konj", "horse", [], 2);
  const n1 = mk("n1", "sn", "word", "riba", "fish", [], 1);
  const n2 = mk("n2", "sn", "word", "krava", "cow", [], 2);
  const n3 = mk("n3", "sn", "word", "ovca", "sheep", [], 3);

  it("B28-AC-3: the same skill first, then the previous skill: the next is not reached while the first two give three", async () => {
    const r = await mustBuild("word_meaning", x, ctxOf([x, y], [p1, p2], [n1, n2]));
    expect([...(r.payload.choices ?? [])].sort()).toEqual(["bird", "cat", "dog", "horse"]);
  });

  it("B28-AC-3: the next skill fills what the skill and the previous leave", async () => {
    const r = await mustBuild("word_meaning", x, ctxOf([x], [p1], [n1, n2, n3]));
    const choices = r.payload.choices ?? [];
    expect(choices).toHaveLength(4);
    expect(choices).toContain("dog");
    expect(choices).toContain("cat");
    expect(choices.filter((c) => ["fish", "cow", "sheep"].includes(c))).toHaveLength(2);
  });

  it("B28-AC-3: one distractor is enough; en->bs takes its distractors from the bs field", async () => {
    const r = await mustBuild("word_produce", x, ctxOf([x], [], [n1]));
    expect([...(r.payload.choices ?? [])].sort()).toEqual(["pas", "riba"]);
  });

  it("B28-AC-3: distractors cross a unit boundary (skill C's previous is skill B, skill A's next is skill B)", async () => {
    const c = await mustBuild("word_meaning", C_W1, ctxFor("sk-c"));
    const bEns = [B_W1, B_W2, B_W3, B_W4].map((w) => w.en);
    const cc = c.payload.choices ?? [];
    expect(cc).toHaveLength(4);
    expect(cc).toContain("goodbye");
    expect(cc.filter((v) => bEns.includes(v))).toHaveLength(3);
    const a = await mustBuild("word_meaning", A_W1, ctxFor("sk-a"));
    const ac = a.payload.choices ?? [];
    expect(ac).toContain("thanks");
    expect(ac).toContain("hello");
    expect(ac.filter((v) => bEns.includes(v))).toHaveLength(2);
  });

  it("B28-AC-3: sentences take their distractors from sentences only", async () => {
    const r = await mustBuild("sentence_meaning", A_S1, ctxFor("sk-a"));
    expect([...(r.payload.choices ?? [])].sort()).toEqual(
      ["He eats fresh bread and cheese.", "How are you?", "I drink cold water.", "Where is my bag?"].sort(),
    );
  });

  it("B28-AC-3: no distractor repeats the answer's text in another case, or another distractor's text", async () => {
    const dupAnswer = mk("d1", "s", "word", "pas2", " Dog ", [], 3);
    const w1 = mk("w1", "s", "word", "voda", "water", [], 4);
    const w2 = mk("w2", "s", "word", "voda2", "WATER", [], 5);
    const v = mk("v", "s", "word", "caj", "tea", [], 6);
    const r = await mustBuild("word_meaning", x, ctxOf([x, dupAnswer, w1, w2, v], [p1], []));
    const choices = r.payload.choices ?? [];
    expect(choices).toHaveLength(4);
    expect(choices.filter((c) => norm(c) === "dog")).toHaveLength(1);
    expect(new Set(choices.map(norm)).size).toBe(4);
    expect(choices).toContain("tea");
    expect(choices).toContain("cat");
    const bs = await mustBuild("word_produce", x, ctxOf([x, mk("e1", "s", "word", "PAS", "e1", [], 3), mk("e2", "s", "word", "ptica", "e2", [], 4), mk("e3", "s", "word", " ptica", "e3", [], 5)]));
    const bc = bs.payload.choices ?? [];
    expect(new Set(bc.map(norm)).size).toBe(bc.length);
    expect(bc.filter((c) => norm(c) === "pas")).toHaveLength(1);
    expect(bc).toHaveLength(2);
  });

  it("B28-AC-3: a skill and neighbours with a single word give that word no multiple-choice or listen kind, and null", async () => {
    const t = await tpl();
    const only = mk("only", "s", "word", "jedini", "only", [rec("jedini")], 1);
    const ctx = ctxOf([only]);
    expect(t.kindsFor(only, ctx)).toEqual(["word_say"]);
    for (const k of ["word_meaning", "word_listen", "word_produce"]) {
      expect(await build(k, only, ctx), k).toBeNull();
    }
    expect(await build("word_say", only, ctx)).not.toBeNull();
  });

  it("B28-AC-3: candidates that all share the answer's text give no distractor and no kind", async () => {
    const t = await tpl();
    const same = mk("same", "s", "word", "isto", "Hello", [rec("isto")], 2);
    const h = mk("h", "s", "word", "zdravo2", "hello", [rec("h")], 1);
    const ctx = ctxOf([h, same]);
    expect(t.kindsFor(h, ctx)).not.toContain("word_meaning");
    expect(t.kindsFor(h, ctx)).not.toContain("word_listen");
    expect(await build("word_meaning", h, ctx)).toBeNull();
    expect(await build("word_listen", h, ctx)).toBeNull();
  });

  it("B28-AC-3: kindsFor agrees with buildExercise over the whole fixture", async () => {
    const t = await tpl();
    for (const sk of COURSE) {
      const ctx = ctxFor(sk.skillId);
      for (const item of sk.items) {
        const names = item.kind === "word" ? WORD_KINDS : SENTENCE_KINDS;
        const listed = t.kindsFor(item, ctx);
        for (const k of names) {
          const built = t.buildExercise(k, item, ctx, t.createRng(3));
          expect(built !== null, `${item.id} ${k}`).toBe(listed.includes(k));
        }
        expect(listed).toEqual(names.filter((k) => listed.includes(k)));
      }
    }
  });
});

describe("tiles", () => {
  const sentenceTokens = (s: Item) => tokensOf(s.bs);
  const candidateTokens = (target: Item, ctx: Ctx) => {
    const out: string[] = [];
    const lower = new Set(sentenceTokens(target).map((t) => t.toLowerCase()));
    const add = (tok: string) => {
      if (!lower.has(tok.toLowerCase()) && !out.some((o) => o.toLowerCase() === tok.toLowerCase())) out.push(tok);
    };
    ctx.skill.filter((i) => i.kind === "sentence" && i.id !== target.id).forEach((s) => tokensOf(s.bs).forEach(add));
    ctx.skill.filter((i) => i.kind === "word").forEach((w) => tokensOf(w.bs).forEach(add));
    return out;
  };

  it("B28-AC-1: a sentence of four tokens gets two distractor tiles, none equal to a sentence token ignoring case, punctuation kept", async () => {
    const ctx = ctxFor("sk-b");
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = await mustBuild("sentence_build", B_S1, ctx, seed);
      expect([r.type, r.tier, r.role, r.itemIds]).toEqual(["word_bank", 4, "production", ["b-s1"]]);
      expect(r.payload.translationDirection).toBe("en->bs");
      expect(r.payload.answer).toBe("Ja pijem hladnu vodu.");
      const choices = r.payload.choices ?? [];
      expect(choices).toHaveLength(6);
      const rest = [...choices];
      for (const tok of sentenceTokens(B_S1)) {
        const at = rest.indexOf(tok);
        expect(at, `token ${tok}`).toBeGreaterThanOrEqual(0);
        rest.splice(at, 1);
      }
      const cands = candidateTokens(B_S1, ctx);
      expect(rest).toHaveLength(2);
      for (const tile of rest) expect(cands).toContain(tile);
      expect(new Set(rest.map((t) => t.toLowerCase())).size).toBe(2);
    }
  });

  it("B28-AC-1: a sentence of six tokens gets three distractor tiles", async () => {
    const ctx = ctxFor("sk-b");
    const r = await mustBuild("sentence_build", B_S2, ctx, 7);
    const choices = r.payload.choices ?? [];
    expect(choices).toHaveLength(9);
    const rest = [...choices];
    for (const tok of sentenceTokens(B_S2)) rest.splice(rest.indexOf(tok), 1);
    expect(rest).toHaveLength(3);
    const cands = candidateTokens(B_S2, ctx);
    for (const tile of rest) expect(cands).toContain(tile);
  });

  it("B28-AC-1: a skill with too few candidates gives fewer tiles", async () => {
    const r = await mustBuild("sentence_build", C_S1, ctxFor("sk-c"));
    const choices = r.payload.choices ?? [];
    expect(choices).toHaveLength(4);
    expect([...choices].sort()).toEqual(["Vidimo", "doviđenja", "se", "sutra"].sort());
    const lone = mk("lone", "s", "sentence", "Samo ovo", "Only this", [], 1);
    const l = await mustBuild("sentence_build", lone, ctxOf([lone]));
    expect([...(l.payload.choices ?? [])].sort()).toEqual(["Samo", "ovo"]);
  });

  it("B28-AC-1: tiles never come from the neighbouring skills", async () => {
    const lone = mk("lone", "s", "sentence", "Samo ovo", "Only this", [], 1);
    const l = await mustBuild("sentence_build", lone, ctxOf([lone], [B_W1, B_S1], [C_W1]));
    expect((l.payload.choices ?? []).length).toBe(2);
  });
});

describe("listen needs a recording", () => {
  it("B28-AC-3: an item whose audio is only placeholders (or empty) gets no listen kind and null", async () => {
    const t = await tpl();
    const w = mk("pw", "sk-b", "word", "molim", "please", [placeholder("molim")], 8);
    const s = mk("ps", "sk-b", "sentence", "Molim vas", "Please you", [placeholder("a"), { voice: "v1", url: "" }], 9);
    const ctx = ctxOf([...ctxFor("sk-b").skill, w, s], ctxFor("sk-b").previous, ctxFor("sk-b").next);
    expect(t.kindsFor(w, ctx)).toEqual(["word_meaning", "word_produce", "word_say"]);
    expect(t.kindsFor(s, ctx)).toEqual(["sentence_meaning", "sentence_build", "sentence_say"]);
    expect(await build("word_listen", w, ctx)).toBeNull();
    expect(await build("sentence_listen", s, ctx)).toBeNull();
    expect(await build("word_listen", B_W3, ctxFor("sk-b"))).toBeNull();
    expect(t.kindsFor(B_W3, ctxFor("sk-b"))).toEqual(["word_meaning", "word_produce", "word_say"]);
    expect(t.kindsFor(B_S3, ctxFor("sk-b"))).not.toContain("sentence_listen");
  });
});

// Every Bosnian string of a payload, by kind (spec: Bosnian from the pool only, Source ids).
function bosnianOf(kind: string, p: Payload): string[] {
  const promptText = p.prompt.includes(": ") ? p.prompt.slice(p.prompt.indexOf(": ") + 2) : undefined;
  switch (kind) {
    case "word_meaning":
    case "sentence_meaning":
      return promptText === undefined ? [] : [promptText];
    case "word_produce":
    case "sentence_build":
      return [p.answer as string, ...(p.choices ?? [])];
    case "match":
      return (p.pairs ?? []).map((q) => q.bs);
    default:
      return [p.targetPhrase as string];
  }
}
const KEY_FOR = Object.fromEntries(TABLE.map((r) => [r.kind, r.key]));

type Case = { label: string; kind: string; items: Item | Item[]; ctx: Ctx; seed: number };
function allCases(): Case[] {
  const cases: Case[] = [];
  for (const withIns of [true, false]) {
    for (const sk of COURSE) {
      const ctx = ctxFor(sk.skillId, withIns);
      for (const item of sk.items) {
        const names = item.kind === "word" ? WORD_KINDS : SENTENCE_KINDS;
        for (const k of names) for (const seed of [1, 2, 3]) cases.push({ label: `${item.id} ${k} ins=${withIns} seed=${seed}`, kind: k, items: item, ctx, seed });
      }
    }
    cases.push({ label: `match ins=${withIns}`, kind: "match", items: [B_W1, B_W2, B_W3, B_W4], ctx: ctxFor("sk-b", withIns), seed: 1 });
    cases.push({ label: `match A+C ins=${withIns}`, kind: "match", items: [A_W1, A_W2, C_W1, B_W1], ctx: ctxFor("sk-b", withIns), seed: 2 });
  }
  return cases;
}

describe("pool strings only", () => {
  it("B28-AC-4: every Bosnian field of every payload is a pool bs, a token of one, or a prompt of an instruction or fallback plus a pool text", async () => {
    const t = await tpl();
    const bsAll = new Set(ALL_ITEMS.map((i) => i.bs));
    const tokenAll = new Set(ALL_ITEMS.flatMap((i) => tokensOf(i.bs)));
    const textAll = new Set([...ALL_ITEMS.flatMap((i) => [i.bs, i.en])]);
    const insBs = new Set(INSTRUCTIONS.map((i) => i.bs));
    const fallbacks = new Set(Object.values(FALLBACK));
    const okString = (s: string | undefined) => s !== undefined && (bsAll.has(s) || tokenAll.has(s));
    let built = 0;
    for (const c of allCases()) {
      const r = t.buildExercise(c.kind, c.items, c.ctx, t.createRng(c.seed));
      if (r === null) continue;
      built++;
      const p = r.payload;
      const at = p.prompt.indexOf(": ");
      const head = at < 0 ? p.prompt : p.prompt.slice(0, at);
      const tail = at < 0 ? undefined : p.prompt.slice(at + 2);
      expect(insBs.has(head) || fallbacks.has(head), `${c.label} prompt head ${p.prompt}`).toBe(true);
      if (tail !== undefined) expect(textAll.has(tail), `${c.label} prompt tail`).toBe(true);
      if (c.kind === "word_produce" || c.kind === "sentence_build") {
        expect(okString(p.answer), `${c.label} answer`).toBe(true);
        for (const ch of p.choices ?? []) expect(okString(ch), `${c.label} choice ${ch}`).toBe(true);
      }
      for (const q of p.pairs ?? []) expect(bsAll.has(q.bs), `${c.label} pair ${q.bs}`).toBe(true);
      if (p.targetPhrase !== undefined) expect(bsAll.has(p.targetPhrase), `${c.label} targetPhrase`).toBe(true);
      for (const w of p.wordAudio ?? []) expect(okString(w.text), `${c.label} wordAudio ${w.text}`).toBe(true);
    }
    expect(built).toBeGreaterThan(50);
  });
});

describe("wordAudio", () => {
  // Rule: one entry per distinct Bosnian string of the payload that equals the bs of a ctx item with a playable
  // recording, with the audio of the first such item (skill, previous, next).
  function expectedEntries(strings: string[], ctx: Ctx) {
    const out: { text: string; audio: Audio[] }[] = [];
    for (const s of strings) {
      if (out.some((e) => e.text === s)) continue;
      const owner = ctxItems(ctx).find((i) => i.bs === s && i.audio.some(isPlayable));
      if (owner) out.push({ text: s, audio: owner.audio });
    }
    return out;
  }
  const byText = (a: { text: string }, b: { text: string }) => a.text.localeCompare(b.text);

  it("B28-AC-1: multiple choice en->bs lists each choice with a playable recording, with its audio, and none without one", async () => {
    const ctx = ctxFor("sk-b");
    const r = await mustBuild("word_produce", B_W1, ctx);
    const wa = r.payload.wordAudio ?? [];
    expect([...wa].sort(byText)).toEqual(expectedEntries(bosnianOf("word_produce", r.payload), ctx).sort(byText));
    expect(wa.map((e) => e.text).sort()).toEqual(["kruh", "sir", "voda"]);
    expect(wa.find((e) => e.text === "voda")?.audio).toEqual(B_W2.audio);
    expect(wa.find((e) => e.text === "mlijeko")).toBeUndefined();
  });

  it("B28-AC-1: match pairs list the pairs with recordings in the order given", async () => {
    const ctx = ctxFor("sk-b");
    const r = await mustBuild("match", [B_W1, B_W2, B_W3, B_W4], ctx);
    expect(r.payload.wordAudio).toEqual([
      { text: "kruh", audio: B_W1.audio },
      { text: "voda", audio: B_W2.audio },
      { text: "sir", audio: B_W4.audio },
    ]);
    const r2 = await mustBuild("match", [B_W4, B_W3, B_W2, B_W1], ctx);
    expect((r2.payload.wordAudio ?? []).map((e) => e.text)).toEqual(["sir", "voda", "kruh"]);
  });

  it("B28-AC-1: the word bank's wordAudio follows the same rule over its answer and tiles", async () => {
    const ctx = ctxFor("sk-b");
    for (const seed of [1, 2, 3]) {
      const r = await mustBuild("sentence_build", B_S1, ctx, seed);
      const wa = r.payload.wordAudio ?? [];
      expect([...wa].sort(byText)).toEqual(expectedEntries(bosnianOf("sentence_build", r.payload), ctx).sort(byText));
      expect(new Set(wa.map((e) => e.text)).size).toBe(wa.length);
    }
  });

  it("B28-AC-1: the first item of the context with that bs gives the audio (skill before previous before next)", async () => {
    const dupPrev = mk("dp", "sp", "word", "kruh", "loaf", [rec("other")], 1);
    const mute = mk("m", "s", "word", "kruh", "bread", [], 1);
    const other = mk("o", "s", "word", "voda", "water", [], 2);
    const first = mk("f", "s", "word", "kruh", "bread", [rec("first")], 3);
    const r = await mustBuild("word_produce", other, ctxOf([other, mute, first], [dupPrev]));
    const e = (r.payload.wordAudio ?? []).find((w) => w.text === "kruh");
    expect(r.payload.choices).toContain("kruh");
    expect(e?.audio).toEqual(first.audio);
  });

  it("B28-AC-1: a string equal to the bs of an item outside the context gets no entry", async () => {
    const outside = mk("outside", "sk-b", "word", "izvan", "outside", [rec("izvan")], 99);
    const r = await mustBuild("word_produce", outside, ctxFor("sk-b"));
    expect(r.payload.answer).toBe("izvan");
    expect((r.payload.wordAudio ?? []).find((e) => e.text === "izvan")).toBeUndefined();
  });

  it("B28-AC-1: bs->en multiple choice and listen have English choices and no wordAudio entry for them", async () => {
    const r = await mustBuild("word_meaning", B_W1, ctxFor("sk-b"));
    for (const e of r.payload.wordAudio ?? []) expect(["kruh", "voda", "mlijeko", "sir"]).toContain(e.text);
  });
});

describe("source ids", () => {
  // Rule: ids of ctx items (skill, previous, next) whose bs equals a Bosnian string of the payload, or (word bank)
  // has a token equal to a tile; then instruction-<key> when the prompt uses the instruction.
  function expectedSources(kind: string, p: Payload, ctx: Ctx): string[] {
    const strings = bosnianOf(kind, p);
    const ids = ctxItems(ctx)
      .filter((i) => strings.includes(i.bs) || (kind === "sentence_build" && tokensOf(i.bs).some((tok) => (p.choices ?? []).includes(tok))))
      .map((i) => i.id);
    const unique = [...new Set(ids)];
    if (ctx.instructions.some((i) => i.id === `instruction-${KEY_FOR[kind]}`)) unique.push(`instruction-${KEY_FOR[kind]}`);
    return unique;
  }

  it("B28-AC-4: a word_produce whose distractor is a word of the previous skill lists that word and the answer's own id", async () => {
    const x = mk("x-1", "sx", "word", "pas", "dog", [], 1);
    const p1 = mk("p-1", "sp", "word", "mačka", "cat", [], 1);
    const r = await mustBuild("word_produce", x, ctxOf([x], [p1], []));
    expect(r.sourceIds).toEqual(["x-1", "p-1", "instruction-choose_word"]);
    const bare = await mustBuild("word_produce", x, ctxOf([x], [p1], [], []));
    expect(bare.sourceIds).toEqual(["x-1", "p-1"]);
  });

  it("B28-AC-4: a word_meaning (English choices) lists only its own item and its instruction", async () => {
    const r = await mustBuild("word_meaning", B_W1, ctxFor("sk-b"));
    expect(r.sourceIds).toEqual(["b-w1", "instruction-translate"]);
    const fb = await mustBuild("word_meaning", B_W1, ctxFor("sk-b", false));
    expect(fb.sourceIds).toEqual(["b-w1"]);
  });

  it("B28-AC-4: a word bank lists the items its distractor tiles come from, then the instruction", async () => {
    const ctx = ctxFor("sk-b");
    for (const seed of [1, 2, 3, 4]) {
      const r = await mustBuild("sentence_build", B_S1, ctx, seed);
      expect(r.sourceIds).toEqual(expectedSources("sentence_build", r.payload, ctx));
      expect(r.sourceIds).toContain("b-s1");
      expect(r.sourceIds[r.sourceIds.length - 1]).toBe("instruction-build");
      const tiles = (r.payload.choices ?? []).filter((c) => !tokensOf(B_S1.bs).includes(c));
      for (const tile of tiles) {
        const owner = ctxItems(ctx).find((i) => tokensOf(i.bs).includes(tile)) as Item;
        expect(r.sourceIds, `source of tile ${tile}`).toContain(owner.id);
      }
    }
  });

  it("B28-AC-4: a prompt with the instruction adds instruction-<key>, one with the English fallback none", async () => {
    const t = await tpl();
    for (const c of allCases()) {
      const r = t.buildExercise(c.kind, c.items, c.ctx, t.createRng(c.seed));
      if (r === null) continue;
      const hasIns = c.ctx.instructions.length > 0;
      expect(r.sourceIds.includes(`instruction-${KEY_FOR[c.kind]}`), c.label).toBe(hasIns);
    }
  });

  it("B28-AC-4: sourceIds name every ctx item whose bs the payload shows, without repeats, for every kind over the fixture", async () => {
    const t = await tpl();
    for (const c of allCases()) {
      const r = t.buildExercise(c.kind, c.items, c.ctx, t.createRng(c.seed));
      if (r === null) continue;
      expect(r.sourceIds, c.label).toEqual(expectedSources(c.kind, r.payload, c.ctx));
      expect(new Set(r.sourceIds).size, c.label).toBe(r.sourceIds.length);
      for (const id of r.itemIds) expect(r.sourceIds, `${c.label} own id`).toContain(id);
    }
  });

  it("B28-AC-4: listen, say and match list their own items and their instruction", async () => {
    const ctx = ctxFor("sk-b");
    expect((await mustBuild("word_listen", B_W1, ctx)).sourceIds).toEqual(["b-w1", "instruction-listen"]);
    expect((await mustBuild("word_say", B_W1, ctx)).sourceIds).toEqual(["b-w1", "instruction-say"]);
    expect((await mustBuild("match", [B_W1, B_W2, B_W3, B_W4], ctx)).sourceIds).toEqual([
      "b-w1",
      "b-w2",
      "b-w3",
      "b-w4",
      "instruction-match",
    ]);
  });
});

describe("the PRNG", () => {
  it("B28-AC-5: createRng(12345) is mulberry32: its first three values are the spec's code's", async () => {
    const t = await tpl();
    const rng = t.createRng(12345);
    expect([rng(), rng(), rng()]).toEqual([0.9797282677609473, 0.3067522644996643, 0.484205421525985]);
    const again = t.createRng(12345);
    expect(again()).toBe(0.9797282677609473);
    expect(t.createRng(12346)()).not.toBe(0.9797282677609473);
  });

  it("B28-AC-5: shuffle is Fisher-Yates from the last index down with j = floor(rng() * (i + 1))", async () => {
    const t = await tpl();
    const seq = [0.5, 0.9, 0.1];
    let n = 0;
    const input = ["a", "b", "c", "d"];
    const out = t.shuffle(input, () => seq[n++] as number);
    // i=3: j=2 -> a b d c; i=2: j=2 -> a b d c; i=1: j=0 -> b a d c
    expect(out).toEqual(["b", "a", "d", "c"]);
    expect(n).toBe(3);
    expect(input).toEqual(["a", "b", "c", "d"]);
    expect(out).not.toBe(input);
  });

  it("B28-AC-5: shuffle with an rng of zeros swaps each index with 0, and a list of one or none draws nothing", async () => {
    const t = await tpl();
    expect(t.shuffle(["a", "b", "c"], () => 0)).toEqual(["b", "c", "a"]);
    let n = 0;
    expect(t.shuffle(["a"], () => (n++, 0))).toEqual(["a"]);
    expect(t.shuffle([], () => (n++, 0))).toEqual([]);
    expect(n).toBe(0);
  });

  it("B28-AC-5: buildExercise draws the three distractor shuffles in order, then the choices shuffle (the numbers of draws follow the lengths)", async () => {
    const t = await tpl();
    // Skill others 3, previous 4, next 2: draws 2 + 3 + 1, then four choices: 3.
    const x = mk("x", "s", "word", "pas", "dog", [rec("pas")], 1);
    const s = [1, 2, 3].map((i) => mk(`s${i}`, "s", "word", `s${i}b`, `s${i}e`, [], i + 1));
    const p = [1, 2, 3, 4].map((i) => mk(`p${i}`, "sp", "word", `p${i}b`, `p${i}e`, [], i));
    const nx = [1, 2].map((i) => mk(`n${i}`, "sn", "word", `n${i}b`, `n${i}e`, [], i));
    let n = 0;
    const rng = () => (n++, 0.5);
    const r = t.buildExercise("word_meaning", x, ctxOf([x, ...s], p, nx), rng);
    expect(r).not.toBeNull();
    expect(n).toBe(2 + 3 + 1 + 3);
  });

  it("B28-AC-5: over the fixture, word_meaning for b-w1 draws 2 + 1 + 0 distractor draws and 3 choice draws", async () => {
    const t = await tpl();
    let n = 0;
    t.buildExercise("word_meaning", B_W1, ctxFor("sk-b"), () => (n++, 0.5));
    expect(n).toBe(6);
  });

  it("B28-AC-5: the distractors come from the first draws: a scripted rng picks the first three of the skill's shuffled others", async () => {
    const t = await tpl();
    const x = mk("x", "s", "word", "pas", "dog", [], 1);
    const o = [1, 2, 3, 4].map((i) => mk(`o${i}`, "s", "word", `o${i}b`, `o${i}e`, [], i + 1));
    let n = 0;
    // Zeros for the three distractor draws: [o1 o2 o3 o4] -> [o4 o2 o3 o1] -> [o3 o2 o4 o1] -> [o2 o3 o4 o1].
    const rng = () => (n++ < 3 ? 0 : 0.5);
    const r = t.buildExercise("word_meaning", x, ctxOf([x, ...o]), rng);
    expect([...(r?.payload.choices ?? [])].sort()).toEqual(["dog", "o2e", "o3e", "o4e"]);
    expect(n).toBe(6);
  });

  it("B28-AC-5: the word bank draws the tiles' shuffle, then the choices' shuffle", async () => {
    const t = await tpl();
    // Candidates of b-s1: 6 + 4 + 4 = 14 -> 13 draws; then 4 tokens + 2 tiles = 6 choices -> 5 draws.
    let n = 0;
    const r = t.buildExercise("sentence_build", B_S1, ctxFor("sk-b"), () => (n++, 0.5));
    expect(r).not.toBeNull();
    expect(n).toBe(13 + 5);
  });
});

describe("seeded", () => {
  it("B28-AC-5: the same items, context and seed give equal payloads", async () => {
    const t = await tpl();
    for (const c of allCases()) {
      const a = t.buildExercise(c.kind, c.items, c.ctx, t.createRng(c.seed));
      const b = t.buildExercise(c.kind, c.items, c.ctx, t.createRng(c.seed));
      expect(b, c.label).toEqual(a);
    }
  });

  it("B28-AC-5: one rng for a session: the same rng state gives the same payload", async () => {
    const t = await tpl();
    const r1 = t.createRng(99);
    const r2 = t.createRng(99);
    for (let i = 0; i < 3; i++) {
      const a = t.buildExercise("word_produce", B_W1, ctxFor("sk-b"), r1);
      const b = t.buildExercise("word_produce", B_W1, ctxFor("sk-b"), r2);
      expect(b).toEqual(a);
    }
  });

  it("B28-AC-5: over 20 seeds the choice order of one exercise differs at least once", async () => {
    const t = await tpl();
    const orders = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const r = t.buildExercise("word_meaning", B_W1, ctxFor("sk-b"), t.createRng(seed));
      orders.add(JSON.stringify(r?.payload.choices));
    }
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe("wordAudio leaves out the prompt", () => {
  // The prompt's text after ": " is a Bosnian string only for sourceIds; wordAudio is built from the answer,
  // the choices, a pair's bs and a tile. In a bs->en multiple choice those are English, so wordAudio is [].
  const cases: [string, Item, string][] = [
    ["word_meaning", B_W1, "sk-b"],
    ["word_meaning", A_W1, "sk-a"],
    ["sentence_meaning", B_S1, "sk-b"],
    ["sentence_meaning", B_S2, "sk-b"],
  ];
  for (const [kind, item, skill] of cases) {
    for (const withIns of [true, false]) {
      const label = `${kind} of ${item.id} ${withIns ? "with" : "without"} the instructions`;
      it(`B28-AC-1: ${label} has an empty wordAudio although the item has a recording`, async () => {
        const ctx = ctxFor(skill, withIns);
        expect(item.audio.some(isPlayable)).toBe(true);
        const r = await mustBuild(kind, item, ctx);
        for (const s of [r.payload.answer ?? "", ...(r.payload.choices ?? [])]) {
          expect(ctxItems(ctx).some((i) => i.bs === s && i.audio.some(isPlayable)), `${s} is no recorded bs`).toBe(false);
        }
        expect(r.payload.wordAudio ?? []).toEqual([]);
      });
      it(`B28-AC-4: ${label} still lists the item's own id in sourceIds`, async () => {
        const r = await mustBuild(kind, item, ctxFor(skill, withIns));
        expect(r.sourceIds).toContain(item.id);
      });
    }
  }
});

describe("match compares case-insensitively without trimming", () => {
  const ctx = () => ctxFor("sk-b");
  const w = (id: string, bs: string, en: string, o: number) => mk(id, "sk-b", "word", bs, en, [], o);

  it("B28-AC-1: bs texts 'Da' and 'da ' differ by a space, so the match is built with four pairs in order", async () => {
    const items = [w("m1", "Da", "yes", 1), w("m2", "da ", "indeed", 2), w("m3", "ne", "no", 3), w("m4", "i", "and", 4)];
    const r = await build("match", items, ctx());
    expect(r).not.toBeNull();
    expect(r?.type).toBe("match_pairs");
    expect(r?.itemIds).toEqual(["m1", "m2", "m3", "m4"]);
    expect(r?.payload.pairs).toEqual([
      { bs: "Da", en: "yes" },
      { bs: "da ", en: "indeed" },
      { bs: "ne", en: "no" },
      { bs: "i", en: "and" },
    ]);
  });

  it("B28-AC-1: bs texts differing only by a leading space and case build the match", async () => {
    const items = [w("m1", "ne", "no", 1), w("m2", " NE", "nope", 2), w("m3", "da", "yes", 3), w("m4", "i", "and", 4)];
    const r = await build("match", items, ctx());
    expect(r).not.toBeNull();
    expect(r?.payload.pairs?.map((p) => p.bs)).toEqual(["ne", " NE", "da", "i"]);
  });

  it("B28-AC-1: en texts 'Yes' and 'yes ' differ by a space, so the match is built with four pairs in order", async () => {
    const items = [w("m1", "da", "Yes", 1), w("m2", "jeste", "yes ", 2), w("m3", "ne", "no", 3), w("m4", "i", "and", 4)];
    const r = await build("match", items, ctx());
    expect(r).not.toBeNull();
    expect(r?.type).toBe("match_pairs");
    expect(r?.payload.pairs).toEqual([
      { bs: "da", en: "Yes" },
      { bs: "jeste", en: "yes " },
      { bs: "ne", en: "no" },
      { bs: "i", en: "and" },
    ]);
  });

  it("B28-AC-1: control, 'Da' and 'da' with no space still give null", async () => {
    const items = [w("m1", "Da", "yes", 1), w("m2", "da", "indeed", 2), w("m3", "ne", "no", 3), w("m4", "i", "and", 4)];
    expect(await build("match", items, ctx())).toBeNull();
  });

  it("B28-AC-1: control, en 'Yes' and 'yes' with no space still give null", async () => {
    const items = [w("m1", "da", "Yes", 1), w("m2", "jeste", "yes", 2), w("m3", "ne", "no", 3), w("m4", "i", "and", 4)];
    expect(await build("match", items, ctx())).toBeNull();
  });
});
