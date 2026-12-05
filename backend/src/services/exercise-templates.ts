import type { ExercisePayload, ExerciseType } from "../db/schema.js";

type Audio = { voice: string; url: string };

/** B27's pool row, in camelCase. */
export interface PoolItem {
  id: string;
  skillId: string | null;
  kind: "word" | "sentence" | "instruction";
  orderIndex: number;
  bs: string;
  en: string;
  words: string[];
  audio: Audio[];
  reviewStatus: string;
}

export interface TemplateContext {
  skill: PoolItem[];
  previous: PoolItem[];
  next: PoolItem[];
  instructions: PoolItem[];
}

export interface KindSpec {
  kind: string;
  type: ExerciseType;
  translationDirection?: "bs->en" | "en->bs";
  tier: number;
  role: "recognition" | "production";
  key: string;
}

export const KINDS: KindSpec[] = [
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

export interface BuiltExercise {
  kind: string;
  type: ExerciseType;
  tier: number;
  role: "recognition" | "production";
  itemIds: string[];
  sourceIds: string[];
  payload: ExercisePayload;
}

const FALLBACKS: Record<string, string> = {
  translate: "Translate",
  translate_sentence: "Translate the sentence",
  choose_word: "Choose the Bosnian word",
  listen: "Listen and choose",
  match: "Match the pairs",
  build: "Build the sentence",
  say: "Say it",
};

export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(list: T[], rng: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i >= 1; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

const isPlayable = (a: Audio) => /^https?:\/\//.test(a.url);
const hasRecording = (item: PoolItem) => item.audio.some(isPlayable);
const tokensOf = (s: string) => s.split(" ").filter((t) => t !== "");
const norm = (s: string) => s.trim().toLowerCase();

function distractors(item: PoolItem, field: "en" | "bs", ctx: TemplateContext, rng: () => number): string[] {
  const same = (list: PoolItem[]) => list.filter((i) => i.kind === item.kind && i.id !== item.id);
  const candidates = [
    ...shuffle(same(ctx.skill), rng),
    ...shuffle(same(ctx.previous), rng),
    ...shuffle(same(ctx.next), rng),
  ];
  const seen = new Set([norm(item[field])]);
  const out: string[] = [];
  for (const c of candidates) {
    if (out.length >= 3) break;
    const key = norm(c[field]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c[field]);
  }
  return out;
}

function tileDistractors(item: PoolItem, ctx: TemplateContext, rng: () => number): string[] {
  const own = new Set(tokensOf(item.bs).map((t) => t.toLowerCase()));
  const candidates: string[] = [];
  const add = (tok: string) => {
    const l = tok.toLowerCase();
    if (own.has(l)) return;
    own.add(l);
    candidates.push(tok);
  };
  for (const s of ctx.skill) if (s.kind === "sentence" && s.id !== item.id) tokensOf(s.bs).forEach(add);
  for (const w of ctx.skill) if (w.kind === "word") tokensOf(w.bs).forEach(add);
  return shuffle(candidates, rng).slice(0, tokensOf(item.bs).length >= 6 ? 3 : 2);
}

function buildPayloadKind(
  spec: KindSpec,
  items: PoolItem[],
  ctx: TemplateContext,
  rng: () => number,
): { payload: ExercisePayload; strings: string[]; tiles: boolean; showsBs: boolean } | null {
  const kind = spec.kind;
  const item = items[0];
  if (kind === "match") {
    if (items.length !== 4 || items.some((i) => i.kind !== "word")) return null;
    if (new Set(items.map((i) => i.bs.toLowerCase())).size !== 4) return null;
    if (new Set(items.map((i) => i.en.toLowerCase())).size !== 4) return null;
    const pairs = items.map((i) => ({ bs: i.bs, en: i.en }));
    return { payload: { prompt: "", pairs }, strings: pairs.map((p) => p.bs), tiles: false, showsBs: false };
  }
  if (items.length !== 1 || item === undefined) return null;
  const isWord = kind.startsWith("word_");
  if (item.kind !== (isWord ? "word" : "sentence")) return null;

  switch (spec.type) {
    case "multiple_choice": {
      const toEn = spec.translationDirection === "bs->en";
      const field = toEn ? "en" : "bs";
      const ds = distractors(item, field, ctx, rng);
      if (ds.length < 1) return null;
      const answer = item[field];
      const choices = shuffle([answer, ...ds], rng);
      return {
        payload: { prompt: "", translationDirection: spec.translationDirection, answer, choices },
        strings: toEn ? [] : [answer, ...choices],
        tiles: false,
        showsBs: toEn,
      };
    }
    case "listen_choose": {
      if (!hasRecording(item)) return null;
      const ds = distractors(item, "en", ctx, rng);
      if (ds.length < 1) return null;
      const choices = shuffle([item.en, ...ds], rng);
      const payload: ExercisePayload = { prompt: "", targetPhrase: item.bs, answer: item.en, choices, audio: item.audio };
      const url = item.audio.find(isPlayable)?.url;
      if (url !== undefined) payload.audioUrl = url;
      return { payload, strings: [item.bs], tiles: false, showsBs: false };
    }
    case "word_bank": {
      const tokens = tokensOf(item.bs);
      const extra = tileDistractors(item, ctx, rng);
      const choices = shuffle([...tokens, ...extra], rng);
      return {
        payload: { prompt: "", translationDirection: spec.translationDirection, answer: item.bs, choices },
        strings: [item.bs, ...choices],
        tiles: true,
        showsBs: false,
      };
    }
    default: {
      const payload: ExercisePayload = { prompt: "", targetPhrase: item.bs, audio: item.audio };
      const url = item.audio.find(isPlayable)?.url;
      if (url !== undefined) payload.audioUrl = url;
      return { payload, strings: [item.bs], tiles: false, showsBs: false };
    }
  }
}

export function buildExercise(
  kind: string,
  items: PoolItem | PoolItem[],
  ctx: TemplateContext,
  rng: () => number,
): BuiltExercise | null {
  const spec = KINDS.find((k) => k.kind === kind);
  if (!spec) return null;
  const list = Array.isArray(items) ? items : [items];
  const built = buildPayloadKind(spec, list, ctx, rng);
  if (!built) return null;
  const { payload, strings, tiles } = built;
  const item = list[0] as PoolItem;

  // Prompt.
  const instruction = ctx.instructions.find((i) => i.id === `instruction-${spec.key}`);
  let shown: string | undefined;
  if (spec.kind === "word_meaning" || spec.kind === "sentence_meaning") shown = item.bs;
  else if (spec.kind === "word_produce" || spec.kind === "sentence_build") shown = item.en;
  const withText = (head: string) => (shown === undefined ? head : `${head}: ${shown}`);
  if (instruction) {
    payload.prompt = withText(instruction.bs);
    payload.promptEn = withText(instruction.en);
  } else {
    payload.prompt = withText(FALLBACKS[spec.key] as string);
  }

  // The Bosnian strings the payload shows.
  const bosnian = built.showsBs ? [item.bs] : strings;
  const context = [...ctx.skill, ...ctx.previous, ...ctx.next];

  if (spec.type === "multiple_choice" || spec.type === "match_pairs" || spec.type === "word_bank") {
    const wordAudio: { text: string; audio: Audio[] }[] = [];
    for (const s of strings) {
      if (wordAudio.some((e) => e.text === s)) continue;
      const owner = context.find((i) => i.bs === s && hasRecording(i));
      if (owner) wordAudio.push({ text: s, audio: owner.audio });
    }
    payload.wordAudio = wordAudio;
  }

  const tileSet = new Set(tiles ? (payload.choices ?? []) : []);
  const sourceIds: string[] = [];
  for (const i of context) {
    if (sourceIds.includes(i.id)) continue;
    if (bosnian.includes(i.bs) || (tiles && tokensOf(i.bs).some((t) => tileSet.has(t)))) sourceIds.push(i.id);
  }
  if (instruction) sourceIds.push(instruction.id);

  return {
    kind: spec.kind,
    type: spec.type,
    tier: spec.tier,
    role: spec.role,
    itemIds: list.map((i) => i.id),
    sourceIds,
    payload,
  };
}

export function kindsFor(item: PoolItem, ctx: TemplateContext): string[] {
  if (item.kind === "instruction") return [];
  const prefix = item.kind === "word" ? "word_" : "sentence_";
  return KINDS.filter((k) => k.kind.startsWith(prefix) && buildExercise(k.kind, item, ctx, createRng(0)) !== null).map(
    (k) => k.kind,
  );
}
