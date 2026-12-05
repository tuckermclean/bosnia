import { describe, it, expect } from "vitest";
import { KINDS } from "../src/services/exercise-templates.js";

// B30: the session assembler, a pure function. The module is loaded lazily so that, before it exists, each case
// fails on its own line. The fixture is two skills in course order (s1 the current one, s2 its next skill), with
// memory states at fixed times; no database, no clock, no network.
type Exercise = {
  kind: string;
  type: string;
  tier: number;
  role: "recognition" | "production";
  itemIds: string[];
  sourceIds: string[];
  payload: Record<string, any>;
};
type AssemblerInput = {
  skillId: string;
  pool: Map<string, Item[]>;
  skillOrder: string[];
  instructions: Item[];
  memory: Map<string, State>;
  reviewCandidates: Item[];
  settings: Settings;
  now: Date;
  seed: number;
};
const ASSEMBLER_MODULE = "../src/services/assembler.js";
async function assemble(input: AssemblerInput): Promise<Exercise[]> {
  const mod = (await import(/* @vite-ignore */ ASSEMBLER_MODULE)) as {
    assembleSession: (input: AssemblerInput) => Exercise[];
  };
  return mod.assembleSession(input);
}

// ---- fixture -------------------------------------------------------------------------------------------------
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
type State = { strength: number; lastSeen: Date; nextDue: Date; lastPromoted: string | null; recent: string };
type Settings = {
  lessonMode: "fixed" | "sessions";
  sessionLength: number;
  reviewShare: number;
  newItems: number;
  completeSessions: number;
  memoryScheme: "leitner";
  leitnerIntervalsDays: number[];
};

const rec = (name: string): Audio => ({ voice: "v1", url: `https://audio.test/${name}.mp3` });
function mk(
  id: string,
  skillId: string | null,
  kind: Item["kind"],
  order: number,
  bs: string,
  en: string,
  words: string[] = [],
  audio: Audio[] = [],
): Item {
  return { id, skillId, kind, orderIndex: order, bs, en, words, audio, reviewStatus: "approved" };
}

// Skill s1 (the current skill): eight words, five sentences. Skill s2 (its next skill): four words, three sentences.
const S1_WORDS: Item[] = [
  mk("w01", "s1", "word", 1, "zdravo", "hello", [], [rec("zdravo")]),
  mk("w02", "s1", "word", 2, "hvala", "thanks", [], [rec("hvala")]),
  mk("w03", "s1", "word", 3, "molim", "please"),
  mk("w04", "s1", "word", 4, "da", "yes", [], [rec("da")]),
  mk("w05", "s1", "word", 5, "ne", "no", [], [rec("ne")]),
  mk("w06", "s1", "word", 6, "voda", "water", [], [rec("voda")]),
  mk("w07", "s1", "word", 7, "kruh", "bread", [], [rec("kruh")]),
  mk("w08", "s1", "word", 8, "sir", "cheese"),
];
const S1_SENTENCES: Item[] = [
  mk("t01", "s1", "sentence", 9, "Hvala za vodu", "Thanks for the water", ["w02", "w06"], [rec("t01")]),
  mk("t02", "s1", "sentence", 10, "Da molim kruh", "Yes please bread", ["w04", "w03", "w07"], [rec("t02")]),
  mk("t03", "s1", "sentence", 11, "Ne hvala sir", "No thanks cheese", ["w05", "w02", "w08"]),
  mk("t04", "s1", "sentence", 12, "Zdravo kako si", "Hello how are you", ["w01"], [rec("t04")]),
  mk("t05", "s1", "sentence", 13, "Molim vodu i kruh", "Water and bread please", ["w03", "w06", "w07"], [rec("t05")]),
];
const S2_WORDS: Item[] = [
  mk("w09", "s2", "word", 1, "kafa", "coffee", [], [rec("kafa")]),
  mk("w10", "s2", "word", 2, "čaj", "tea", [], [rec("caj")]),
  mk("w11", "s2", "word", 3, "mlijeko", "milk", [], [rec("mlijeko")]),
  mk("w12", "s2", "word", 4, "sok", "juice"),
];
const S2_SENTENCES: Item[] = [
  mk("t06", "s2", "sentence", 5, "Ja pijem kafu", "I drink coffee", ["w09"], [rec("t06")]),
  mk("t07", "s2", "sentence", 6, "Pijem čaj ujutro", "I drink tea in the morning", ["w10"], [rec("t07")]),
  mk("t08", "s2", "sentence", 7, "Molim mlijeko i sok", "Milk and juice please", ["w03", "w11", "w12"]),
];
const KEYS: [string, string, string][] = [
  ["translate", "Prevedi", "Translate"],
  ["listen", "Slušaj i izaberi", "Listen and choose"],
  ["match", "Spoji parove", "Match the pairs"],
  ["say", "Reci", "Say it"],
];
const INSTRUCTIONS: Item[] = KEYS.map(([key, bs, en], i) => mk(`instruction-${key}`, null, "instruction", i + 1, bs, en));

const POOL = new Map<string, Item[]>([
  ["s1", [...S1_WORDS, ...S1_SENTENCES]],
  ["s2", [...S2_WORDS, ...S2_SENTENCES]],
]);
const SKILL_ORDER = ["s1", "s2"];
const ITEM = new Map<string, Item>([...POOL.values()].flat().map((i) => [i.id, i]));

const SETTINGS: Settings = {
  lessonMode: "sessions",
  sessionLength: 12,
  reviewShare: 0.25,
  newItems: 4,
  completeSessions: 2,
  memoryScheme: "leitner",
  leitnerIntervalsDays: [0, 1, 3, 7, 16],
};
const NOW = new Date("2026-03-10T12:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const ahead = (days: number) => new Date(NOW.getTime() + days * DAY);
/** A state: strength, last seen `seen` days ago, next due `due` days from now (negative: overdue). */
function st(strength: number, seen: number, due: number, recent = ""): State {
  return { strength, lastSeen: ago(seen), nextDue: ahead(due), lastPromoted: null, recent };
}
const mem = (entries: [string, State][]) => new Map<string, State>(entries);

// ---- helpers -------------------------------------------------------------------------------------------------
const WORD_REC = ["word_meaning", "word_listen"];
const WORD_PROD = ["word_produce", "word_say"];
const SENTENCE_REC = ["sentence_meaning", "sentence_listen"];
const roleOfKind = (kind: string) => KINDS.find((k) => k.kind === kind)!.role;

function input(over: Partial<Omit<AssemblerInput, "settings">> & { settings?: Partial<Settings> } = {}): AssemblerInput {
  return {
    skillId: "s1",
    pool: POOL,
    skillOrder: SKILL_ORDER,
    instructions: INSTRUCTIONS,
    memory: mem([]),
    reviewCandidates: [],
    now: NOW,
    seed: 1,
    ...over,
    settings: { ...SETTINGS, ...(over.settings ?? {}) },
  };
}
const item = (id: string) => ITEM.get(id)!;
const items = (...list: string[]) => list.map(item);
const summary = (plan: Exercise[]) => plan.map((e) => ({ kind: e.kind, itemIds: e.itemIds }));
const allIds = (plan: Exercise[]) => new Set(plan.flatMap((e) => e.itemIds));
/** The exercises of one item alone (not a match). */
const own = (plan: Exercise[], id: string) => plan.filter((e) => e.itemIds.length === 1 && e.itemIds[0] === id);
const shares = (a: Exercise, b: Exercise) => a.itemIds.some((x) => b.itemIds.includes(x));
const mean = (xs: Exercise[]) => xs.reduce((s, e) => s + e.tier, 0) / xs.length;
const inList = (v: string, list: string[]) => list.includes(v);

/** Pairs a before b sharing an item id where a is a production and b a recognition. */
function productionAheadOfRecognition(plan: Exercise[]): string[] {
  const out: string[] = [];
  plan.forEach((a, i) =>
    plan.slice(i + 1).forEach((b) => {
      if (a.role === "production" && b.role === "recognition" && shares(a, b)) out.push(`${a.kind}(${a.itemIds}) before ${b.kind}(${b.itemIds})`);
    }),
  );
  return out;
}
/** Neighbours of one type where a later exercise of another type could move between them (the order's rule). */
function movableRepeats(plan: Exercise[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < plan.length; i++) {
    const cur = plan[i]!;
    if (cur.type !== plan[i - 1]!.type) continue;
    for (let j = i + 1; j < plan.length; j++) {
      const x = plan[j]!;
      if (x.type === cur.type) continue;
      const blocked = x.role === "production" && plan.slice(i, j).some((y) => y.role === "recognition" && shares(x, y));
      if (!blocked) {
        out.push(`${cur.type} twice at ${i - 1},${i} while ${x.kind}(${x.itemIds}) at ${j} could move`);
        break;
      }
    }
  }
  return out;
}

const tokensOf = (s: string) => s.split(" ").filter((t) => t !== "");
function ctxFor(skillId: string): Ctx {
  const k = SKILL_ORDER.indexOf(skillId);
  const list = (id: string | undefined) => (id === undefined ? [] : (POOL.get(id) ?? []));
  return { skill: list(skillId), previous: list(SKILL_ORDER[k - 1]), next: list(SKILL_ORDER[k + 1]), instructions: INSTRUCTIONS };
}
/** B28's sourceIds, recomputed from the payload: the id of each context item whose bs the payload shows. */
function expectedSourceIds(e: Exercise): string[] {
  const first = item(e.itemIds[0]!);
  const ctx = ctxFor(first.skillId!);
  const spec = KINDS.find((k) => k.kind === e.kind)!;
  const p = e.payload;
  let strings: string[];
  let tiles = false;
  if (e.kind === "word_meaning" || e.kind === "sentence_meaning") strings = [first.bs];
  else if (spec.type === "listen_choose" || spec.type === "speak") strings = [p.targetPhrase];
  else if (spec.type === "match_pairs") strings = (p.pairs as { bs: string }[]).map((x) => x.bs);
  else {
    strings = [p.answer, ...p.choices];
    tiles = spec.type === "word_bank";
  }
  const tileSet = new Set<string>(tiles ? p.choices : []);
  const out: string[] = [];
  for (const i of [...ctx.skill, ...ctx.previous, ...ctx.next]) {
    if (out.includes(i.id)) continue;
    if (strings.includes(i.bs) || (tiles && tokensOf(i.bs).some((t) => tileSet.has(t)))) out.push(i.id);
  }
  if (p.promptEn !== undefined) out.push(`instruction-${spec.key}`);
  return out;
}

/** The pinned fixture: a weak and a due word in memory, three review candidates, three new items, a longer session. */
function pinnedInput(seed: number): AssemblerInput {
  return input({
    seed,
    memory: mem([
      ["w05", st(1, 3, -2)],
      ["w03", st(3, 5, -1)],
    ]),
    reviewCandidates: items("w09", "t06", "w10"),
    settings: { sessionLength: 14, newItems: 3 },
  });
}
const CANDIDATES = items("w09", "w10", "w11", "w12", "t06", "t07");
/** A fixture with a first session and three candidates, and the pinned one, for the order cases. */
const ORDER_FIXTURES: ((seed: number) => AssemblerInput)[] = [
  (seed) => input({ seed, reviewCandidates: CANDIDATES.slice(0, 3) }),
  (seed) => input({ seed }),
  pinnedInput,
];

// ---- cases ---------------------------------------------------------------------------------------------------
describe("first session", () => {
  it("B30-AC-1: with no memory and no candidates the plan has sessionLength (12) exercises", async () => {
    const plan = await assemble(input());
    expect(plan).toHaveLength(12);
  });

  it("B30-AC-3: the first four words of the pool only, each with a recognition then a later production, and no sentence", async () => {
    const plan = await assemble(input());
    expect([...allIds(plan)].sort()).toEqual(["w01", "w02", "w03", "w04"]);
    for (const id of ["w01", "w02", "w03", "w04"]) {
      const mine = own(plan, id);
      const rec = plan.findIndex((e) => e.itemIds.length === 1 && e.itemIds[0] === id && e.role === "recognition");
      const prod = plan.findIndex((e) => e.itemIds.length === 1 && e.itemIds[0] === id && e.role === "production");
      expect(rec, `${id} recognition`).toBeGreaterThanOrEqual(0);
      expect(prod, `${id} production`).toBeGreaterThan(rec);
      expect(mine.length).toBeGreaterThanOrEqual(2);
    }
    expect(plan.every((e) => e.itemIds.every((id) => id.startsWith("w")))).toBe(true);
  });

  it("B30-AC-1: the other four exercises are one match of those four words and three more of kinds they do not have yet", async () => {
    const plan = await assemble(input());
    const matches = plan.filter((e) => e.kind === "match");
    expect(matches).toHaveLength(1);
    expect(matches[0]!.itemIds).toEqual(["w01", "w02", "w03", "w04"]);
    expect(matches[0]!.type).toBe("match_pairs");
    const singles = plan.filter((e) => e.kind !== "match");
    expect(singles).toHaveLength(11);
    const pairs = singles.map((e) => `${e.itemIds[0]}:${e.kind}`);
    expect(new Set(pairs).size).toBe(11);
    for (const e of singles) expect(inList(e.kind, [...WORD_REC, ...WORD_PROD])).toBe(true);
    // the three top-up rounds go to the first three words in item order
    const counts = ["w01", "w02", "w03", "w04"].map((id) => own(plan, id).length).sort();
    expect(counts).toEqual([2, 3, 3, 3]);
  });

  it("B30-AC-2: new words are taken in pool order, as many as the budget allows", async () => {
    const plan = await assemble(input({ settings: { sessionLength: 6 } }));
    expect([...allIds(plan)].sort()).toEqual(["w01", "w02", "w03"]);
    expect(plan).toHaveLength(6);
  });

  it("B30-AC-1: a session of another length has that many exercises", async () => {
    for (const n of [4, 8, 10]) expect(await assemble(input({ settings: { sessionLength: n } }))).toHaveLength(n);
  });
});

describe("weak and due first", () => {
  const memory = () =>
    mem([
      ["w02", st(2, 4, -3)], // weak, strength 2
      ["w05", st(1, 6, -1)], // weak, strength 1
      ["w08", st(4, 8, -5)], // due, next due five days ago
      ["w03", st(3, 2, -2)], // due, next due two days ago
      ["w07", st(4, 1, 3)], // seen, neither weak nor due
    ]);

  it("B30-AC-2: the weak items come first, strength 1 before 2, then the due ones by next due", async () => {
    const expected: string[][] = [["w05"], ["w05", "w02"], ["w05", "w02", "w08"], ["w05", "w02", "w08", "w03"]];
    for (let n = 1; n <= 4; n++) {
      const plan = await assemble(input({ memory: memory(), settings: { sessionLength: n } }));
      expect(plan, `length ${n}`).toHaveLength(n);
      expect([...allIds(plan)].sort(), `length ${n}`).toEqual([...expected[n - 1]!].sort());
    }
  });

  it("B30-AC-2: due items go by next due, not by last seen or pool order", async () => {
    // w06 is due earliest but seen most recently; w02 is first in the pool and seen longest ago
    const memory = mem([
      ["w02", st(4, 9, -1)],
      ["w06", st(4, 1, -5)],
    ]);
    const one = await assemble(input({ memory, settings: { sessionLength: 1 } }));
    expect([...allIds(one)]).toEqual(["w06"]);
    const two = await assemble(input({ memory, settings: { sessionLength: 2 } }));
    expect([...allIds(two)].sort()).toEqual(["w02", "w06"]);
  });

  it("B30-AC-2: only newItems new items appear, new words in pool order, then the other seen items", async () => {
    // unseen: w01, w04, w06 and (eligible: w05, w02, w08 seen) t03
    const two = await assemble(input({ memory: memory(), settings: { newItems: 2 } }));
    const unseen = ["w01", "w04", "w06", "t03"];
    expect(unseen.filter((id) => allIds(two).has(id)).sort()).toEqual(["w01", "w04"]);
    const three = await assemble(input({ memory: memory(), settings: { newItems: 3 } }));
    expect(unseen.filter((id) => allIds(three).has(id)).sort()).toEqual(["w01", "w04", "w06"]);
    const four = await assemble(input({ memory: memory(), settings: { newItems: 4 } }));
    expect(unseen.filter((id) => allIds(four).has(id)).sort()).toEqual(["t03", "w01", "w04", "w06"]);
    for (const id of ["w05", "w02", "w08", "w03", "w07"]) expect(allIds(two).has(id), id).toBe(true);
  });

  it("B30-AC-2: an item at strength 3 with two misses in recent is weak: it comes before the due items and is a production", async () => {
    const memory = mem([
      ["w01", st(3, 1, 4, "00")], // weak by its misses, not due
      ["w02", st(4, 8, -5)], // due
      ["w03", st(3, 2, -2)], // due
    ]);
    for (let n = 1; n <= 3; n++) {
      const plan = await assemble(input({ memory, settings: { sessionLength: n } }));
      expect(plan, `length ${n}`).toHaveLength(n);
      expect([...allIds(plan)].sort(), `length ${n}`).toEqual(["w01", "w02", "w03"].slice(0, n).sort());
    }
    const [e] = own(await assemble(input({ memory, settings: { sessionLength: 1 } })), "w01");
    expect(e!.role).toBe("production");
    expect(inList(e!.kind, WORD_PROD)).toBe(true);
  });

  it("B30-AC-2: the oldest seen items are taken after the new ones, by last seen", async () => {
    const memory2 = mem([
      ["w01", st(3, 1, 4)],
      ["w02", st(3, 9, 4)],
      ["w03", st(3, 5, 4)],
      ["w04", st(3, 7, 4)],
    ]);
    // no weak, no due; new words w05..: newItems 1 -> w05 (two exercises), then the oldest seen: w02, w04
    const plan = await assemble(input({ memory: memory2, settings: { sessionLength: 4, newItems: 1 } }));
    expect([...allIds(plan)].sort()).toEqual(["w02", "w04", "w05"]);
  });
});

describe("two slots, one left", () => {
  it("B30-AC-2: with 11 one-exercise items ahead of the new words the first new word is skipped and the next one-exercise item takes the last slot", async () => {
    const due = (id: string) => [id, st(3, 6, -1)] as [string, State];
    const memory = mem([
      ...["w01", "w02", "w03", "w04", "w05", "w06", "t01", "t02", "t03", "t04", "t05"].map(due),
      ["w08", st(4, 2, 5)], // seen, not due: an "other seen" item, one exercise
    ]);
    const plan = await assemble(input({ memory }));
    expect(plan).toHaveLength(12);
    expect(allIds(plan).has("w07")).toBe(false);
    expect(own(plan, "w08")).toHaveLength(1);
    for (const id of ["w01", "w02", "w03", "w04", "w05", "w06", "t01", "t02", "t03", "t04", "t05"]) {
      expect(own(plan, id), id).toHaveLength(1);
    }
  });
});

describe("sentences", () => {
  const seenWords = (...ids: string[]) => ids.map((id) => [id, st(3, 2, 4)] as [string, State]);

  it("B30-AC-2: a sentence is in no plan until each of its words has a state", async () => {
    // w02 unseen: t01 (w02, w06) and t03 (w05, w02, w08) wait; t02, t04, t05 have all their words seen
    const before = await assemble(input({ memory: mem(seenWords("w01", "w03", "w04", "w05", "w06", "w07", "w08")) }));
    expect(allIds(before).has("t01")).toBe(false);
    expect(allIds(before).has("t03")).toBe(false);
    for (const id of ["t02", "t04", "t05"]) expect(own(before, id), id).toHaveLength(1);
    // w02 seen too (the oldest): every sentence is eligible, the first four by pool order are taken
    const memory = mem([...seenWords("w01", "w03", "w04", "w05", "w06", "w07", "w08"), ["w02", st(3, 9, 4)]]);
    const after = await assemble(input({ memory }));
    for (const id of ["t01", "t02", "t03", "t04"]) expect(own(after, id), id).toHaveLength(1);
  });

  it("B30-AC-3: an unseen sentence takes one recognition exercise", async () => {
    const memory = mem([...seenWords("w01", "w03", "w04", "w05", "w06", "w07", "w08"), ["w02", st(3, 9, 4)]]);
    const plan = await assemble(input({ memory }));
    for (const id of ["t01", "t02", "t03", "t04"]) {
      const [e] = own(plan, id);
      expect(e!.role, id).toBe("recognition");
      expect(inList(e!.kind, SENTENCE_REC), id).toBe(true);
    }
  });

  it("B30-AC-2: unseen sentences count against newItems together with the new words", async () => {
    const memory = mem([...seenWords("w01", "w03", "w04", "w05", "w06", "w07", "w08"), ["w02", st(3, 9, 4)]]);
    // eight seen words and sentences only: newItems 4 takes t01..t04, not t05
    const four = await assemble(input({ memory, settings: { newItems: 4 } }));
    expect(allIds(four).has("t05")).toBe(false);
    // one new word (w02 unseen) and the eligible sentences: w02, then t02, t04 with newItems 3 (t05 does not fit)
    const memoryA = mem(seenWords("w01", "w03", "w04", "w05", "w06", "w07", "w08"));
    const three = await assemble(input({ memory: memoryA, settings: { sessionLength: 4, newItems: 3 } }));
    expect([...allIds(three)].sort()).toEqual(["t02", "t04", "w02"]);
    expect(own(three, "w02")).toHaveLength(2);
    // with newItems 4 the third eligible sentence t05 is taken too
    const fourA = await assemble(input({ memory: memoryA, settings: { sessionLength: 5, newItems: 4 } }));
    expect([...allIds(fourA)].sort()).toEqual(["t02", "t04", "t05", "w02"]);
  });

  it("B30-AC-2: a sentence with a word of an earlier skill is eligible, that word counting as seen", async () => {
    // skill s2: t08's words are w03 (s1, not in memory), w11 and w12 (s2, seen); t07 waits on the unseen w10
    const memory = mem(seenWords("w09", "w11", "w12"));
    const plan = await assemble(input({ skillId: "s2", memory, settings: { sessionLength: 7 } }));
    expect(plan).toHaveLength(7);
    const mine = own(plan, "t08");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.role).toBe("recognition");
    expect(inList(mine[0]!.kind, SENTENCE_REC)).toBe(true);
    expect(allIds(plan).has("t07")).toBe(false);
  });
});

describe("strength", () => {
  it("B30-AC-3: a seen word at strength 1 or 2 gets a recognition kind, from 3 a production kind", async () => {
    for (const strength of [1, 2, 3, 4, 5]) {
      const memory = mem([["w01", st(strength, 1, -1)]]);
      const plan = await assemble(input({ memory, settings: { sessionLength: 1 } }));
      expect(plan, `strength ${strength}`).toHaveLength(1);
      const e = plan[0]!;
      expect(e.itemIds).toEqual(["w01"]);
      if (strength <= 2) {
        expect(e.role).toBe("recognition");
        expect(inList(e.kind, WORD_REC), `strength ${strength}: ${e.kind}`).toBe(true);
      } else {
        expect(e.role).toBe("production");
        expect(inList(e.kind, WORD_PROD), `strength ${strength}: ${e.kind}`).toBe(true);
      }
    }
  });

  it("B30-AC-3: a seen word at strength 2 and one at 4 in one plan: a recognition kind and a production kind", async () => {
    const memory = mem([
      ["w01", st(2, 3, -1)],
      ["w02", st(4, 3, -1)],
    ]);
    const plan = await assemble(input({ memory, settings: { sessionLength: 2 } }));
    expect(inList(own(plan, "w01")[0]!.kind, WORD_REC)).toBe(true);
    expect(inList(own(plan, "w02")[0]!.kind, WORD_PROD)).toBe(true);
  });

  it("B30-AC-3: a word with no distractor and no playable recording gets production only, seen or new", async () => {
    const solo = mk("x01", "solo", "word", 1, "mir", "peace");
    const pool = new Map<string, Item[]>([["solo", [solo]]]);
    const base = { skillId: "solo", pool, skillOrder: ["solo"] };
    const seen = await assemble(input({ ...base, memory: mem([["x01", st(2, 1, -1)]]) }));
    expect(summary(seen)).toEqual([{ kind: "word_say", itemIds: ["x01"] }]);
    const fresh = await assemble(input({ ...base }));
    expect(summary(fresh)).toEqual([{ kind: "word_say", itemIds: ["x01"] }]);
  });
});

describe("review share", () => {
  const reviewIds = new Set(CANDIDATES.map((c) => c.id));
  const split = (plan: Exercise[]) => {
    const review = plan.filter((e) => e.itemIds.every((id) => reviewIds.has(id)));
    return { review, skill: plan.filter((e) => !e.itemIds.some((id) => reviewIds.has(id))) };
  };

  it("B30-AC-1: with six candidates and reviewShare 0.25, three exercises are candidates' and nine the skill's", async () => {
    const plan = await assemble(input({ reviewCandidates: CANDIDATES }));
    expect(plan).toHaveLength(12);
    const { review, skill } = split(plan);
    expect(review).toHaveLength(3);
    expect(skill).toHaveLength(9);
    expect(review.map((e) => e.itemIds[0]).sort()).toEqual(["w09", "w10", "w11"]);
    // a candidate without a state gets a recognition exercise
    for (const e of review) expect(e.role).toBe("recognition");
  });

  it("B30-AC-1: with two candidates, two and ten", async () => {
    const plan = await assemble(input({ reviewCandidates: CANDIDATES.slice(0, 2) }));
    expect(plan).toHaveLength(12);
    const { review, skill } = split(plan);
    expect(review).toHaveLength(2);
    expect(skill).toHaveLength(10);
  });

  it("B30-AC-1: with no candidates all twelve are the skill's", async () => {
    const plan = await assemble(input({ reviewCandidates: [] }));
    const { review, skill } = split(plan);
    expect(review).toHaveLength(0);
    expect(skill).toHaveLength(12);
  });

  it("B30-AC-1: the share is rounded as JavaScript does, 2.5 to 3", async () => {
    const plan = await assemble(input({ reviewCandidates: CANDIDATES, settings: { sessionLength: 10 } }));
    expect(plan).toHaveLength(10);
    const { review, skill } = split(plan);
    expect(review).toHaveLength(3);
    expect(skill).toHaveLength(7);
  });

  it("B30-AC-1: a share below a half rounds down, 2.4 to 2", async () => {
    const plan = await assemble(input({ reviewCandidates: CANDIDATES, settings: { reviewShare: 0.2 } }));
    expect(plan).toHaveLength(12);
    const { review, skill } = split(plan);
    expect(review).toHaveLength(2);
    expect(skill).toHaveLength(10);
  });

  it("B30-AC-1: a share of zero gives no review exercise even with candidates", async () => {
    const plan = await assemble(input({ reviewCandidates: CANDIDATES, settings: { reviewShare: 0 } }));
    expect(split(plan).review).toHaveLength(0);
    expect(plan).toHaveLength(12);
  });

  it("B30-AC-3: a candidate with a state takes the role of its strength", async () => {
    const memory = mem([
      ["w09", st(2, 3, -1)],
      ["w10", st(4, 3, -1)],
    ]);
    const plan = await assemble(input({ memory, reviewCandidates: items("w09", "w10"), settings: { reviewShare: 0.25, sessionLength: 8 } }));
    expect(inList(own(plan, "w09")[0]!.kind, WORD_REC)).toBe(true);
    expect(inList(own(plan, "w10")[0]!.kind, WORD_PROD)).toBe(true);
    expect(plan).toHaveLength(8);
  });
});

describe("order", () => {
  it("B30-AC-4: over 200 seeds every new word's recognition comes before its production, no production is ahead of a recognition sharing an item, and nothing moves out of its place", async () => {
    for (const fixture of ORDER_FIXTURES) {
      for (let seed = 1; seed <= 200; seed++) {
        const plan = await assemble(fixture(seed));
        expect(plan.length).toBeGreaterThan(0);
        expect(productionAheadOfRecognition(plan), `seed ${seed}`).toEqual([]);
        for (const id of ["w01", "w02", "w04"]) {
          const mine = plan.filter((e) => e.itemIds.includes(id));
          if (mine.length === 0) continue;
          const firstProd = mine.findIndex((e) => e.role === "production");
          const lastRec = mine.map((e) => e.role).lastIndexOf("recognition");
          expect(lastRec, `seed ${seed} ${id}`).toBeLessThan(firstProd);
        }
      }
    }
  });

  it("B30-AC-4: over 200 seeds no two neighbours share a type where the plan has another type that could move there", async () => {
    for (const fixture of ORDER_FIXTURES) {
      for (let seed = 1; seed <= 200; seed++) {
        const plan = await assemble(fixture(seed));
        expect(movableRepeats(plan), `seed ${seed}`).toEqual([]);
      }
    }
  });

  it("B30-AC-4: over 200 seeds the mean tier of the last third is above that of the first third", async () => {
    for (const fixture of ORDER_FIXTURES) {
      for (let seed = 1; seed <= 200; seed++) {
        const plan = await assemble(fixture(seed));
        const k = Math.floor(plan.length / 3);
        expect(k).toBeGreaterThan(0);
        expect(mean(plan.slice(-k)), `seed ${seed}`).toBeGreaterThan(mean(plan.slice(0, k)));
      }
    }
  });
});

describe("pinned", () => {
  it("B30-AC-5: for seed 12345 the plan's kinds and item ids equal the list derived from the rules", async () => {
    // Derived by hand from the rules (item order w05 w03 w01 w02 w04; draws in plan order, the top-up's match then
    // two kind picks, the review exercises, then the shuffle; stable sort by tier and role; one swap pass).
    const plan = await assemble(pinnedInput(12345));
    expect(summary(plan)).toEqual([
      { kind: "word_listen", itemIds: ["w02"] },
      { kind: "word_meaning", itemIds: ["w04"] },
      { kind: "word_listen", itemIds: ["w05"] },
      { kind: "word_meaning", itemIds: ["w10"] },
      { kind: "word_listen", itemIds: ["w01"] },
      { kind: "word_meaning", itemIds: ["w09"] },
      { kind: "match", itemIds: ["w05", "w01", "w02", "w04"] },
      { kind: "word_meaning", itemIds: ["w05"] },
      { kind: "word_say", itemIds: ["w04"] },
      { kind: "word_produce", itemIds: ["w02"] },
      { kind: "word_say", itemIds: ["w03"] },
      { kind: "word_produce", itemIds: ["w01"] },
      { kind: "sentence_listen", itemIds: ["t06"] },
      { kind: "word_produce", itemIds: ["w03"] },
    ]);
  });
});

describe("deterministic", () => {
  it("B30-AC-5: the same input twice gives equal plans", async () => {
    const a = await assemble(pinnedInput(12345));
    const b = await assemble(pinnedInput(12345));
    expect(b).toEqual(a);
    const c = await assemble(input({ seed: 7, reviewCandidates: CANDIDATES }));
    const d = await assemble(input({ seed: 7, reviewCandidates: CANDIDATES }));
    expect(d).toEqual(c);
  });

  it("B30-AC-5: another seed gives a different plan", async () => {
    const a = await assemble(pinnedInput(12345));
    const b = await assemble(pinnedInput(54321));
    expect(JSON.stringify(b)).not.toBe(JSON.stringify(a));
  });

  it("B30-AC-5: the input is not changed", async () => {
    const memory = mem([["w05", st(1, 3, -2)]]);
    const before = JSON.stringify([...memory]);
    const pool = new Map(POOL);
    await assemble(input({ memory, pool }));
    expect(JSON.stringify([...memory])).toBe(before);
    expect([...pool.keys()]).toEqual(["s1", "s2"]);
  });
});

describe("source ids", () => {
  it("B30-AC-5: every exercise carries B28's sourceIds for its items and context", async () => {
    const plans = [
      await assemble(pinnedInput(12345)),
      await assemble(input({ seed: 3, reviewCandidates: CANDIDATES })),
      await assemble(input({ seed: 4, memory: mem([...["w01", "w02", "w03", "w04", "w05", "w06", "w07", "w08"].map((id) => [id, st(3, 2, 4)] as [string, State])]) })),
    ];
    for (const seed of [1, 2, 3, 4, 5]) {
      const allSeen = mem([..."w01 w02 w03 w04 w05 w06 w07 w08 t01 t02 t03 t04 t05".split(" ")].map((id) => [id, st(3, 2, -1)] as [string, State]));
      plans.push(await assemble(input({ seed, memory: allSeen })));
    }
    expect(plans.some((p) => p.some((e) => e.kind === "sentence_build"))).toBe(true);
    for (const plan of plans) {
      expect(plan.length).toBeGreaterThan(0);
      for (const e of plan) {
        expect(e.sourceIds.length, e.kind).toBeGreaterThan(0);
        for (const id of e.itemIds) expect(e.sourceIds, `${e.kind} ${id}`).toContain(id);
        expect(e.sourceIds, `${e.kind}(${e.itemIds})`).toEqual(expectedSourceIds(e));
      }
    }
  });

  it("B30-AC-5: a review exercise is built with its own skill's context", async () => {
    const plan = await assemble(input({ seed: 5, reviewCandidates: items("t06", "w09", "w10") }));
    for (const id of ["t06", "w09", "w10"]) {
      const [e] = own(plan, id);
      expect(e!.sourceIds).toEqual(expectedSourceIds(e!));
    }
  });

  it("B30-AC-5: a review word of s2 draws its choices from s2's own words, not from the current skill s1", async () => {
    const s2En = new Set(S2_WORDS.map((w) => w.en));
    let checked = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = await assemble(input({ seed, reviewCandidates: items("w09", "w10", "w11", "w12") }));
      for (const id of ["w09", "w10", "w11", "w12"]) {
        for (const e of own(plan, id).filter((x) => x.kind === "word_meaning" || x.kind === "word_listen")) {
          // s2 has three other words, so the context's own skill fills every distractor slot.
          expect(e.payload.choices.length, `${e.kind} ${id} seed ${seed}`).toBe(4);
          for (const c of e.payload.choices as string[]) expect(s2En.has(c), `${e.kind} ${id} seed ${seed}: ${c}`).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("small pool", () => {
  const tiny = [
    mk("p01", "tiny", "word", 1, "jedan", "one", [], [rec("jedan")]),
    mk("p02", "tiny", "word", 2, "dva", "two", [], [rec("dva")]),
    mk("p03", "tiny", "word", 3, "tri", "three"),
  ];
  const tinyPool = new Map<string, Item[]>([["tiny", tiny]]);
  const tinyInput = (seed: number) =>
    input({ skillId: "tiny", pool: tinyPool, skillOrder: ["tiny"], seed });

  it("B30-AC-1: a skill of three words gives at most twelve exercises, fewer when every kind is used", async () => {
    for (const seed of [1, 2, 3, 12345]) {
      const plan = await assemble(tinyInput(seed));
      // p01 and p02 have four kinds each, p03 (no recording) three: eleven exercises in all
      expect(plan, `seed ${seed}`).toHaveLength(11);
    }
  });

  it("B30-AC-1: no item and kind pair twice, every item's exercises of distinct kinds, no match", async () => {
    for (const seed of [1, 2, 3, 12345]) {
      const plan = await assemble(tinyInput(seed));
      expect(plan.length).toBeLessThanOrEqual(12);
      expect(plan.some((e) => e.kind === "match")).toBe(false);
      const pairs = plan.map((e) => `${e.itemIds.join("+")}:${e.kind}`);
      expect(new Set(pairs).size, `seed ${seed}`).toBe(pairs.length);
      for (const p of tiny) {
        const kinds = own(plan, p.id).map((e) => e.kind);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("B30-AC-1: with four kinds on each of three words the plan is exactly twelve", async () => {
    const full = [
      mk("q01", "full", "word", 1, "jedan", "one", [], [rec("jedan")]),
      mk("q02", "full", "word", 2, "dva", "two", [], [rec("dva")]),
      mk("q03", "full", "word", 3, "tri", "three", [], [rec("tri")]),
    ];
    const plan = await assemble(input({ skillId: "full", pool: new Map([["full", full]]), skillOrder: ["full"], seed: 9 }));
    expect(plan).toHaveLength(12);
    const pairs = plan.map((e) => `${e.itemIds.join("+")}:${e.kind}`);
    expect(new Set(pairs).size).toBe(12);
  });
});
