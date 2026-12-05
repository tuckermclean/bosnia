import type { LearningSettings } from "../learning-settings.js";
import {
  KINDS,
  buildExercise,
  createRng,
  kindsFor,
  shuffle,
  type BuiltExercise,
  type PoolItem,
  type TemplateContext,
} from "./exercise-templates.js";
import { getMemoryScheme, type ItemState } from "./memory.js";

/** A built exercise; a review exercise (and every one of a practice session) carries its items' skill. */
export type PlannedExercise = BuiltExercise & { skillId?: string };
export type SessionPlan = PlannedExercise[];

export interface AssemblerInput {
  skillId: string | null;
  pool: Map<string, PoolItem[]>;
  skillOrder: string[];
  instructions: PoolItem[];
  memory: Map<string, ItemState>;
  reviewCandidates: PoolItem[];
  settings: LearningSettings;
  now: Date;
  seed: number;
}

type Role = "recognition" | "production";
const ROLE_OF = new Map(KINDS.map((k) => [k.kind, k.role]));
const other = (r: Role): Role => (r === "recognition" ? "production" : "recognition");

/** A skill's words by orderIndex, then its sentences by orderIndex. */
function poolOrder(items: PoolItem[]): PoolItem[] {
  const by = (kind: string) => items.filter((i) => i.kind === kind).sort((a, b) => a.orderIndex - b.orderIndex);
  return [...by("word"), ...by("sentence")];
}

interface Taken {
  item: PoolItem;
  ctx: TemplateContext;
  kinds: string[];
  built: string[];
}

export function assembleSession(input: AssemblerInput): SessionPlan {
  const { settings, memory, now } = input;
  const scheme = getMemoryScheme(settings);
  const rng = createRng(input.seed);

  const ordered = new Map<string, PoolItem[]>();
  for (const [id, items] of input.pool) ordered.set(id, poolOrder(items));
  const skillOf = new Map<string, string>();
  for (const [id, items] of ordered) for (const i of items) skillOf.set(i.id, id);

  const ctxCache = new Map<string, TemplateContext>();
  const ctxFor = (skillId: string): TemplateContext => {
    const cached = ctxCache.get(skillId);
    if (cached) return cached;
    const k = input.skillOrder.indexOf(skillId);
    const list = (id: string | undefined) => (id === undefined ? [] : (ordered.get(id) ?? []));
    const ctx: TemplateContext = {
      skill: list(skillId),
      previous: k > 0 ? list(input.skillOrder[k - 1]) : [],
      next: k >= 0 ? list(input.skillOrder[k + 1]) : [],
      instructions: input.instructions,
    };
    ctxCache.set(skillId, ctx);
    return ctx;
  };

  const n = settings.sessionLength;
  const r = Math.min(Math.round(n * settings.reviewShare), input.reviewCandidates.length);
  const c = n - r;

  /** Build one exercise of `item` with a kind picked among `kinds` (the kind pick, then buildExercise's draws). */
  const make = (item: PoolItem, kinds: string[], ctx: TemplateContext): BuiltExercise | null => {
    const kind = kinds[Math.floor(rng() * kinds.length)];
    if (kind === undefined) return null;
    return buildExercise(kind, item, ctx, rng);
  };
  const kindsOfRole = (kinds: string[], role: Role) => kinds.filter((k) => ROLE_OF.get(k) === role);
  /** The role an item takes: the wanted one, or the other when it has no kind of it. */
  const takeRole = (kinds: string[], want: Role): Role => (kindsOfRole(kinds, want).length > 0 ? want : other(want));

  const exercises: PlannedExercise[] = [];

  // ---- the current skill's items
  const current = input.skillId === null ? [] : (ordered.get(input.skillId) ?? []);
  const pos = new Map(current.map((i, idx) => [i.id, idx]));
  const byPool = (a: PoolItem, b: PoolItem) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0);
  const stateOf = (i: PoolItem) => memory.get(i.id);
  const seen = current.filter((i) => stateOf(i) !== undefined);
  const weak = seen.filter((i) => scheme.isWeak(stateOf(i)!));
  const due = seen.filter((i) => !scheme.isWeak(stateOf(i)!) && scheme.isDue(stateOf(i)!, now));
  const rest = seen.filter((i) => !weak.includes(i) && !due.includes(i));
  weak.sort((a, b) => stateOf(a)!.strength - stateOf(b)!.strength || byPool(a, b));
  due.sort((a, b) => stateOf(a)!.nextDue.getTime() - stateOf(b)!.nextDue.getTime() || byPool(a, b));
  rest.sort((a, b) => stateOf(a)!.lastSeen.getTime() - stateOf(b)!.lastSeen.getTime() || byPool(a, b));
  const newWords = current.filter((i) => i.kind === "word" && stateOf(i) === undefined);
  const eligible = (s: PoolItem) =>
    s.words.every((w) => {
      const owner = skillOf.get(w);
      return owner === undefined || owner !== input.skillId || memory.has(w);
    });
  const newSentences = current.filter((i) => i.kind === "sentence" && stateOf(i) === undefined && eligible(i));
  const fresh = new Set<string>([...newWords, ...newSentences].map((i) => i.id));
  const scan = [...weak, ...due, ...newWords, ...newSentences, ...rest];

  const ctx = ctxFor(input.skillId ?? "");
  const taken: Taken[] = [];
  let newTaken = 0;
  let count = 0;
  for (const item of scan) {
    if (count >= c) break;
    const isNew = fresh.has(item.id);
    if (isNew && newTaken >= settings.newItems) continue;
    const kinds = kindsFor(item, ctx);
    const state = stateOf(item);
    let roles: Role[];
    if (item.kind === "word" && state === undefined) {
      const first = takeRole(kinds, "recognition");
      roles = kindsOfRole(kinds, "recognition").length > 0 && kindsOfRole(kinds, "production").length > 0 ? ["recognition", "production"] : [first];
    } else if (state === undefined) {
      roles = [takeRole(kinds, "recognition")];
    } else {
      roles = [takeRole(kinds, state.strength <= 2 ? "recognition" : "production")];
    }
    if (kindsOfRole(kinds, roles[0]!).length === 0) continue;
    if (roles.length > c - count) continue;
    const entry: Taken = { item, ctx, kinds, built: [] };
    for (const role of roles) {
      const e = make(item, kindsOfRole(kinds, role), ctx);
      if (!e) continue;
      exercises.push(e);
      entry.built.push(e.kind);
      count++;
    }
    taken.push(entry);
    if (isNew) newTaken++;
  }

  // ---- top-up
  /** B30's top-up over `list`: a match of the first four words with a recognition exercise, then the unbuilt kinds in turn. */
  const topUp = (list: Taken[], target: number, mark: boolean) => {
    const add = (e: BuiltExercise, item: PoolItem) => {
      exercises.push(mark && item.skillId !== null ? { ...e, skillId: item.skillId } : e);
      count++;
    };
    if (count < target) {
      const four = list
        .filter((t) => t.item.kind === "word" && t.built.some((k) => ROLE_OF.get(k) === "recognition"))
        .slice(0, 4)
        .map((t) => t.item);
      if (four.length === 4) {
        const m = buildExercise("match", four, mark ? ctxFor(four[0]!.skillId ?? "") : ctx, rng);
        if (m) add(m, four[0]!);
      }
    }
    for (let progress = true; progress && count < target; ) {
      progress = false;
      for (const t of list) {
        if (count >= target) break;
        const left = t.kinds.filter((k) => !t.built.includes(k));
        if (left.length === 0) continue;
        const e = make(t.item, left, t.ctx);
        if (!e) continue;
        add(e, t.item);
        t.built.push(e.kind);
        progress = true;
      }
    }
  };
  topUp(taken, c, false);

  // ---- review exercises
  const reviewTaken: Taken[] = [];
  for (const cand of input.reviewCandidates.slice(0, r)) {
    const cctx = ctxFor(cand.skillId ?? "");
    const kinds = kindsFor(cand, cctx);
    const state = memory.get(cand.id);
    const role = takeRole(kinds, state === undefined || state.strength <= 2 ? "recognition" : "production");
    const e = make(cand, kindsOfRole(kinds, role), cctx);
    if (e) {
      exercises.push(cand.skillId !== null ? { ...e, skillId: cand.skillId } : e);
      reviewTaken.push({ item: cand, ctx: cctx, kinds, built: [e.kind] });
    }
  }
  // ---- a practice session (no current skill): the top-up runs over the review items taken
  if (input.skillId === null) {
    count = exercises.length;
    topUp(reviewTaken, n, true);
  }

  // ---- order
  const plan = shuffle(exercises, rng)
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.tier - b.e.tier || (a.e.role === b.e.role ? 0 : a.e.role === "recognition" ? -1 : 1) || a.i - b.i)
    .map((x) => x.e);
  const shares = (a: PlannedExercise, b: PlannedExercise) => a.itemIds.some((x) => b.itemIds.includes(x));
  for (let changed = true, guard = 0; changed && guard < plan.length + 2; guard++) {
    changed = false;
    for (let i = 1; i < plan.length; i++) {
      const cur = plan[i]!;
      if (cur.type !== plan[i - 1]!.type) continue;
      for (let j = i + 1; j < plan.length; j++) {
        const x = plan[j]!;
        if (x.type === cur.type) continue;
        const blocked = x.role === "production" && plan.slice(i, j).some((y) => y.role === "recognition" && shares(x, y));
        if (blocked) continue;
        plan.splice(j, 1);
        plan.splice(i, 0, x);
        changed = true;
        break;
      }
    }
  }
  return plan;
}
