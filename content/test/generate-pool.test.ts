/**
 * C12 pool-generation: the `generate-pool` stage (`runGeneratePool`).
 *
 * Offline: a temporary CONTENT_DATA_ROOT with an in-test blueprint and skill files and a
 * scripted fake provider. The stage module is imported dynamically inside each test so a
 * missing module fails each test on its own line rather than the whole file at collection.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { GenerateOptions, LLMProvider } from "../src/llm.js";
import {
  CourseSchema,
  INSTRUCTION_KEYS,
  InstructionsSchema,
  SkillSchema,
  type Blueprint,
  type Sentence,
  type Skill,
} from "../src/schema.js";

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSX = path.resolve(CONTENT_DIR, "..", "node_modules", ".bin", "tsx");

interface PoolResult {
  written: string[];
  failed: string[];
}
type RunGeneratePool = (opts: {
  provider?: LLMProvider;
  skillId?: string;
  force?: boolean;
}) => Promise<PoolResult>;

async function loadStage(): Promise<RunGeneratePool> {
  // A variable specifier keeps `tsc` from requiring the module to exist.
  const spec = pathToFileURL(path.join(CONTENT_DIR, "src", "generate-pool.ts")).href;
  const mod = (await import(/* @vite-ignore */ spec)) as { runGeneratePool: RunGeneratePool };
  return mod.runGeneratePool;
}

// ── Fixture ──────────────────────────────────────────────────────────────────

const A = "a1-u1-s1";
const B = "a1-u1-s2";
const GRAMMAR: Record<string, string> = {
  [A]: "informal vs formal address",
  [B]: "accusative of drinks",
};
const VOCAB: Record<string, string[]> = {
  [A]: ["zdravo", "hvala", "molim"],
  [B]: ["kafa", "čaj", "voda"],
};

const blueprint: Blueprint = {
  language: "bs",
  levels: ["A1"],
  units: [
    {
      id: "a1-u1",
      level: "A1",
      order: 1,
      title: "Osnove",
      titleEn: "Basics",
      theme: "Greetings and drinks.",
      skills: [A, B].map((id, i) => ({
        id,
        order: i + 1,
        title: id === A ? "Pozdravi" : "Piće",
        titleEn: id === A ? "Greetings" : "Drinks",
        grammarFocus: GRAMMAR[id]!,
        targetVocabCount: 3,
      })),
    },
  ],
};

function sent(bs: string, words: string[], en = `en: ${bs}`): Sentence {
  return { bs, en, words };
}

function makeSkill(id: string, sentences: Sentence[] | undefined, status = "reviewed"): Skill {
  return SkillSchema.parse({
    id,
    order: id === A ? 1 : 2,
    title: id === A ? "Pozdravi" : "Piće",
    titleEn: id === A ? "Greetings" : "Drinks",
    grammarTip: "Tip sa č ć đ š ž.",
    reviewStatus: status,
    vocab: VOCAB[id]!.map((bs) => ({ bs, en: `en-${bs}` })),
    ...(sentences ? { sentences } : {}),
    lessons: [
      {
        id: `${id}-l1`,
        order: 1,
        title: "Lekcija",
        exercises: [{ id: `${id}-l1-e1`, type: "speak", prompt: "Reci", targetPhrase: VOCAB[id]![0]! }],
      },
    ],
  });
}

const existingA = [sent("Zdravo, hvala", ["zdravo", "hvala"])];
const fullB = [
  sent("Kafa, molim", ["kafa", "molim"]),
  sent("Voda, hvala", ["voda", "hvala"]),
  sent("Čaj, molim", ["čaj", "molim"]),
  sent("Kafa i čaj", ["kafa", "čaj"]),
];
const fullA = [
  ...existingA,
  sent("Molim te", ["molim"]),
  sent("Hvala puno", ["hvala"]),
  sent("Zdravo svima", ["zdravo"]),
];

const INSTR_FILE = {
  reviewStatus: "reviewed",
  items: Object.fromEntries(INSTRUCTION_KEYS.map((k) => [k, { bs: `bs-${k}`, en: `en-${k}` }])),
};

function instrReply(omit?: string): string {
  return JSON.stringify(
    Object.fromEntries(INSTRUCTION_KEYS.filter((k) => k !== omit).map((k) => [k, { bs: `Radi ${k}`, en: `Do ${k}` }])),
  );
}

const reply = (...s: Sentence[]) => JSON.stringify({ sentences: s });
const THROW = Symbol("throw");
type Reply = string | typeof THROW;

interface Call {
  kind: "draft" | "review" | "instructions";
  skill?: string;
  prompt: string;
  options?: GenerateOptions;
}

/**
 * Scripted provider. A call is told apart by its content: the instructions prompt names all
 * seven instruction keys; otherwise the skill is the one whose own vocab (latest first) is
 * in the prompt; a skill call is a review when its prompt carries a sentence of the last
 * draft reply that is not yet in that skill's file (the draft prompt only lists the
 * existing sentences).
 */
class Scripted implements LLMProvider {
  readonly name = "scripted";
  calls: Call[] = [];
  private lastDraft: Record<string, Sentence[]> = {};
  constructor(
    private skillFile: (id: string) => string,
    private script: {
      draft?: Record<string, Reply[]>;
      review?: Record<string, Reply[]>;
      instructions?: Reply[];
    },
  ) {}

  of(kind: Call["kind"], skill?: string): Call[] {
    return this.calls.filter((c) => c.kind === kind && (skill === undefined || c.skill === skill));
  }

  async generate(prompt: string, options?: GenerateOptions): Promise<string> {
    if (INSTRUCTION_KEYS.every((k) => prompt.includes(k))) {
      this.calls.push({ kind: "instructions", prompt, options });
      return this.take(this.script.instructions);
    }
    const skill = [B, A].find((id) => prompt.includes(VOCAB[id]![0]!))!;
    let onDisk = "";
    try {
      onDisk = readFileSync(this.skillFile(skill), "utf-8");
    } catch {
      /* no file */
    }
    const pending = (this.lastDraft[skill] ?? []).filter((s) => !onDisk.includes(JSON.stringify(s.bs)));
    const isReview = pending.some((s) => prompt.includes(s.bs));
    this.calls.push({ kind: isReview ? "review" : "draft", skill, prompt, options });
    if (isReview) {
      const q = this.script.review?.[skill];
      if (!q || q.length === 0) return reply(...this.lastDraft[skill]!);
      return this.take(q);
    }
    const out = this.take(this.script.draft?.[skill]);
    try {
      this.lastDraft[skill] = JSON.parse(out).sentences ?? [];
    } catch {
      this.lastDraft[skill] = [];
    }
    return out;
  }

  private take(q: Reply[] | undefined): string {
    const r = q?.shift();
    if (r === undefined) throw new Error("scripted provider: no reply left");
    if (r === THROW) throw new Error("scripted provider: simulated provider error");
    return r;
  }
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[path.relative(dir, p)] = readFileSync(p, "utf-8");
    }
  };
  walk(dir);
  return out;
}

describe("generate-pool (C12)", () => {
  let root: string;
  let saved: { pool?: string; data?: string };
  const genDir = () => path.join(root, "generated");
  const skillPath = (id: string) => path.join(genDir(), "skills", `${id}.json`);
  const readSkill = async (id: string) => JSON.parse(await readFile(skillPath(id), "utf-8")) as Skill;

  async function setup(opts: {
    a?: Sentence[] | undefined;
    b?: Sentence[] | undefined;
    status?: string;
    instructions?: boolean;
    pool?: string | undefined;
  }) {
    await mkdir(path.join(genDir(), "skills"), { recursive: true });
    await writeFile(path.join(genDir(), "blueprint.json"), JSON.stringify(blueprint, null, 2));
    await writeFile(skillPath(A), `${JSON.stringify(makeSkill(A, opts.a, opts.status), null, 2)}\n`);
    await writeFile(skillPath(B), `${JSON.stringify(makeSkill(B, opts.b, opts.status), null, 2)}\n`);
    if (opts.instructions !== false) {
      await writeFile(path.join(genDir(), "instructions.json"), `${JSON.stringify(INSTR_FILE, null, 2)}\n`);
    }
    if (opts.pool === undefined) delete process.env.POOL_SENTENCES_PER_SKILL;
    else process.env.POOL_SENTENCES_PER_SKILL = opts.pool;
  }

  const provider = (script: ConstructorParameters<typeof Scripted>[1]) =>
    new Scripted(skillPath, script);

  /** Stage failure: a rejection, or skills in `failed`. */
  async function run(
    p: LLMProvider,
    extra: { skillId?: string; force?: boolean } = {},
  ): Promise<{ rejected: boolean; result?: PoolResult }> {
    const runGeneratePool = await loadStage();
    try {
      return { rejected: false, result: await runGeneratePool({ provider: p, ...extra }) };
    } catch {
      return { rejected: true };
    }
  }

  beforeEach(async () => {
    saved = { pool: process.env.POOL_SENTENCES_PER_SKILL, data: process.env.CONTENT_DATA_ROOT };
    root = await mkdtemp(path.join(os.tmpdir(), "C12-pool-"));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = root;
  });

  afterEach(async () => {
    if (saved.pool === undefined) delete process.env.POOL_SENTENCES_PER_SKILL;
    else process.env.POOL_SENTENCES_PER_SKILL = saved.pool;
    if (saved.data === undefined) delete process.env.CONTENT_DATA_ROOT;
    else process.env.CONTENT_DATA_ROOT = saved.data;
    await rm(root, { recursive: true, force: true });
  });

  const n1 = sent("Molim te", ["molim"]);
  const n2 = sent("Hvala puno", ["hvala"]);
  const n3 = sent("Zdravo svima", ["zdravo"]);

  it("C12-AC-1 fills the gap: appends the missing sentences, keeps the first, unreviewed, prompt and maxTokens", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const before = await readSkill(A);
    const bBytes = await readFile(skillPath(B), "utf-8");
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] } });
    const out = await run(p);
    expect(out.rejected).toBe(false);
    expect(out.result).toEqual({ written: [A], failed: [] });

    const after = await readSkill(A);
    expect(after.sentences).toEqual([...existingA, n1, n2, n3]);
    expect(after.sentences![0]).toEqual(before.sentences![0]);
    expect(after.reviewStatus).toBe("unreviewed");
    expect(after.vocab).toEqual(before.vocab);
    expect(after.lessons).toEqual(before.lessons);
    // C12-AC-1: a skill with nothing appended is untouched, status included.
    expect(await readFile(skillPath(B), "utf-8")).toBe(bBytes);
    expect((await readSkill(B)).reviewStatus).toBe("reviewed");
    expect(p.calls.filter((c) => c.skill === B)).toHaveLength(0);

    const draft = p.of("draft", A);
    expect(draft.length).toBeGreaterThanOrEqual(1);
    for (const v of VOCAB[A]!) expect(draft[0]!.prompt).toContain(v);
    expect(draft[0]!.prompt).toContain(GRAMMAR[A]);
    expect(p.of("review", A).length).toBeGreaterThanOrEqual(1);
    for (const c of p.calls) expect(c.options?.maxTokens).toBe(8192);
  });

  it("C12-AC-1 default target is 24 sentences per skill", async () => {
    await setup({ a: existingA, b: fullB.concat(Array.from({ length: 20 }, (_, i) => sent(`Voda ${i}`, ["voda"]))), pool: undefined });
    const many = Array.from({ length: 30 }, (_, i) => sent(`Zdravo broj ${i}`, ["zdravo"]));
    const p = provider({ draft: { [A]: [reply(...many)] } });
    const out = await run(p);
    expect(out.rejected).toBe(false);
    const after = await readSkill(A);
    expect(after.sentences).toHaveLength(24);
    expect(after.sentences!.slice(0, 1)).toEqual(existingA);
    expect(after.sentences!.slice(1)).toEqual(many.slice(0, 23));
  });

  it("C12-AC-1 fewer accepted: two of three missing appended, a rerun fills the rest", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const p = provider({ draft: { [A]: [reply(n1, n2), reply(n3)] } });
    await run(p);
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2]);
    const calls = p.calls.length;
    await run(p);
    expect(p.calls.length).toBeGreaterThan(calls);
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
  });

  it("C12-AC-1 more cut: a reply with five appends the first three", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const extra = [sent("Hvala vam", ["hvala"]), sent("Zdravo vama", ["zdravo"])];
    const p = provider({ draft: { [A]: [reply(n1, n2, n3, ...extra)] } });
    await run(p);
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
  });

  it("C12-AC-2 cached: a second run makes no LLM call and changes no file", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] } });
    await run(p);
    const calls = p.calls.length;
    const files = snapshot(root);
    const out = await run(p);
    expect(out.rejected).toBe(false);
    expect(out.result!.failed).toEqual([]);
    expect(p.calls.length).toBe(calls);
    expect(snapshot(root)).toEqual(files);
  });

  it("C12-AC-1 append-only under --force: new sentences come after, nothing existing changes, instructions untouched", async () => {
    await setup({ a: fullA, b: fullB, pool: "4" });
    const beforeA = await readSkill(A);
    const beforeB = await readSkill(B);
    const instrBytes = await readFile(path.join(genDir(), "instructions.json"), "utf-8");
    const newA = [sent("Hvala vam", ["hvala"]), sent("Zdravo vama", ["zdravo"]), sent("Molim vas", ["molim"]), sent("Hvala lijepa", ["hvala"])];
    const newB = [sent("Voda i čaj", ["voda", "čaj"]), sent("Kafa, hvala", ["kafa", "hvala"]), sent("Čaj, voda", ["čaj", "voda"]), sent("Molim kafu", ["kafa", "molim"])];
    const p = provider({ draft: { [A]: [reply(...newA)], [B]: [reply(...newB)] } });
    const out = await run(p, { force: true });
    expect(out.rejected).toBe(false);
    expect([...out.result!.written].sort()).toEqual([A, B]);
    const afterA = await readSkill(A);
    const afterB = await readSkill(B);
    expect(afterA.sentences).toEqual([...beforeA.sentences!, ...newA]);
    expect(afterB.sentences).toEqual([...beforeB.sentences!, ...newB]);
    expect(afterA.vocab).toEqual(beforeA.vocab);
    expect(afterB.lessons).toEqual(beforeB.lessons);
    expect(afterA.reviewStatus).toBe("unreviewed");
    expect(afterB.reviewStatus).toBe("unreviewed");
    expect(p.of("instructions")).toHaveLength(0);
    expect(await readFile(path.join(genDir(), "instructions.json"), "utf-8")).toBe(instrBytes);
  });

  it("C12-AC-1 duplicates dropped: a repeat of an existing sentence with other case, and a repeat within the reply", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const dupExisting = sent("ZDRAVO, HVALA!", ["zdravo", "hvala"]);
    const dupOwn = sent("molim te", ["molim"]);
    const p = provider({ draft: { [A]: [reply(dupExisting, n1, dupOwn, n2, n3)] } });
    await run(p);
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
  });

  it("C12-AC-2 instructions once: one call writes all seven keys unreviewed; a second run makes none", async () => {
    await setup({ a: fullA, b: fullB, pool: "4", instructions: false });
    const p = provider({ instructions: [instrReply()] });
    const out = await run(p);
    expect(out.rejected).toBe(false);
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]!.kind).toBe("instructions");
    const file = InstructionsSchema.parse(JSON.parse(await readFile(path.join(genDir(), "instructions.json"), "utf-8")));
    expect(Object.keys(file.items).sort()).toEqual([...INSTRUCTION_KEYS].sort());
    expect(file.reviewStatus).toBe("unreviewed");
    expect(file.items.say).toEqual({ bs: "Radi say", en: "Do say" });
    await run(p);
    expect(p.calls).toHaveLength(1);
  });

  it("C12-AC-2 instructions: a reply lacking a key is retried once", async () => {
    await setup({ a: fullA, b: fullB, pool: "4", instructions: false });
    const p = provider({ instructions: [instrReply("match"), instrReply()] });
    await run(p);
    expect(p.of("instructions")).toHaveLength(2);
    const file = InstructionsSchema.parse(JSON.parse(await readFile(path.join(genDir(), "instructions.json"), "utf-8")));
    expect(file.items.match.bs).toBe("Radi match");
  });

  it("C12-AC-2 instructions: a reply lacking a key twice writes no file and the stage fails", async () => {
    await setup({ a: fullA, b: fullB, pool: "4", instructions: false });
    const p = provider({ instructions: [instrReply("build"), instrReply("build"), instrReply()] });
    const out = await run(p);
    expect(p.of("instructions")).toHaveLength(2);
    const { existsSync } = await import("node:fs");
    expect(existsSync(path.join(genDir(), "instructions.json"))).toBe(false);
    // "exits non-zero": the run rejects or reports a failure (the API shape is not fixed).
    expect(out.rejected || out.result!.failed.length > 0).toBe(true);
  });

  const badDrafts: Array<[string, Reply]> = [
    ["a C11 error (words text that is no vocab)", reply(sent("Molim te", ["nepoznato"]))],
    ["a draft that does not parse", "this is not json {{{"],
    ["a provider error", THROW],
  ];
  it.each(badDrafts)("C12-AC-3 bad reply: %s twice leaves the skill unchanged and listed in failed, others written", async (_n, bad) => {
    await setup({ a: existingA, b: [fullB[0]!], pool: "3" });
    const aBytes = await readFile(skillPath(A), "utf-8");
    const bNew = [sent("Voda, hvala", ["voda", "hvala"]), sent("Čaj, molim", ["čaj", "molim"])];
    const p = provider({ draft: { [A]: [bad, bad], [B]: [reply(...bNew)] } });
    const out = await run(p);
    expect(out.rejected).toBe(false);
    expect(out.result!.failed).toEqual([A]);
    expect(out.result!.written).toEqual([B]);
    expect(await readFile(skillPath(A), "utf-8")).toBe(aBytes);
    expect(p.of("draft", A)).toHaveLength(2);
    expect((await readSkill(B)).sentences).toEqual([fullB[0], ...bNew]);
    expect((await readSkill(B)).reviewStatus).toBe("unreviewed");
  });

  it("C12-AC-3 bad reply: one failed attempt is retried and the retry succeeds", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const bad = reply(sent("Molim te", ["nepoznato"]));
    const p = provider({ draft: { [A]: [bad, reply(n1, n2, n3)] } });
    const out = await run(p);
    expect(out.result).toEqual({ written: [A], failed: [] });
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
  });

  const badReviews: Array<[string, Reply]> = [
    ["not JSON", "review says: looks fine {{{"],
    ["a list with a C11 error", reply(sent("Molim te", ["nepoznato"]), n2, n3)],
  ];
  it.each(badReviews)("C12-AC-4 self-review fallback: a review reply that is %s keeps the validated draft", async (_n, review) => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] }, review: { [A]: [review] } });
    const out = await run(p);
    expect(out.result).toEqual({ written: [A], failed: [] });
    expect(p.of("review", A).length).toBeGreaterThanOrEqual(1);
    expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
  });

  it("C12-AC-4 reassembled: course.json holds the new sentences (and the instructions) after the run", async () => {
    await setup({ a: existingA, b: fullB, pool: "4", instructions: false });
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] }, instructions: [instrReply()] });
    const out = await run(p);
    expect(out.rejected).toBe(false);
    const course = CourseSchema.parse(JSON.parse(await readFile(path.join(genDir(), "course.json"), "utf-8")));
    const skills = course.units.flatMap((u) => u.skills);
    expect(skills.find((s) => s.id === A)!.sentences).toEqual([...existingA, n1, n2, n3]);
    expect(skills.find((s) => s.id === A)!.reviewStatus).toBe("unreviewed");
    expect(course.instructions?.reviewStatus).toBe("unreviewed");
    expect(Object.keys(course.instructions!.items)).toHaveLength(7);
  });

  it.each(["0", "abc", "-2", "2.5"])("C12-AC-5 POOL_SENTENCES_PER_SKILL=%s rejects naming the variable, before any call", async (value) => {
    await setup({ a: existingA, b: fullB, pool: value });
    const runGeneratePool = await loadStage();
    const p = provider({ draft: { [A]: [reply(n1)] } });
    await expect(runGeneratePool({ provider: p })).rejects.toThrow(/POOL_SENTENCES_PER_SKILL/);
    expect(p.calls).toHaveLength(0);
  });

  it("C12-AC-5 an unknown skillId rejects naming the id before any call", async () => {
    await setup({ a: existingA, b: fullB, pool: "4", instructions: false });
    const runGeneratePool = await loadStage();
    const p = provider({ draft: { [A]: [reply(n1)] }, instructions: [instrReply()] });
    await expect(runGeneratePool({ provider: p, skillId: "no-such-skill" })).rejects.toThrow(/no-such-skill/);
    expect(p.calls).toHaveLength(0);
  });

  it("C12-AC-5 the CLI without a provider key exits 1 and writes no file", async () => {
    await setup({ a: existingA, b: fullB, pool: "4", instructions: false });
    const before = snapshot(root);
    const env: NodeJS.ProcessEnv = { ...process.env, CONTENT_DATA_ROOT: root, POOL_SENTENCES_PER_SKILL: "4" };
    delete env.ANTHROPIC_API_KEY;
    delete env.OPENAI_API_KEY;
    const res = spawnSync(TSX, [path.join(CONTENT_DIR, "src", "generate-pool.ts")], {
      cwd: CONTENT_DIR,
      env,
      encoding: "utf-8",
      timeout: 60_000,
    });
    // A missing script also exits 1, so the stage must exist and be what refused.
    expect(res.stderr).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND|ENOENT/);
    expect(res.status).toBe(1);
    expect(snapshot(root)).toEqual(before);
  });

  it("C12-AC-6 the script: package.json has generate-pool, the README names it, its usage and POOL_SENTENCES_PER_SKILL", () => {
    const pkg = JSON.parse(readFileSync(path.join(CONTENT_DIR, "package.json"), "utf-8"));
    expect(pkg.scripts["generate-pool"]).toContain("generate-pool.ts");
    const readme = readFileSync(path.join(CONTENT_DIR, "README.md"), "utf-8");
    expect(readme).toContain("npm run generate-pool");
    expect(readme).toContain("[skillId]");
    expect(readme).toContain("--force");
    expect(readme).toContain("POOL_SENTENCES_PER_SKILL");
    // the stage is listed in the pipeline steps before audio
    expect(readme.indexOf("npm run generate-pool")).toBeLessThan(readme.indexOf("npm run audio"));
  });
  // ── Added after review of 52df543 (the lines above are frozen) ──

  it("C12-AC-4 a valid review that differs from the draft is the list appended, not the draft", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const fixed = [n1, n2, n3].map((s) => sent(s.bs, s.words, `Corrected: ${s.bs}`));
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] }, review: { [A]: [reply(...fixed)] } });
    const out = await run(p);
    expect(out.result).toEqual({ written: [A], failed: [] });
    expect(p.of("review", A).length).toBeGreaterThanOrEqual(1);
    expect((await readSkill(A)).sentences).toEqual([...existingA, ...fixed]);
  });

  it("C12-AC-1 the draft prompt names the skill's existing sentences (bs texts)", async () => {
    const existing = [sent("Zdravo, hvala", ["zdravo", "hvala"]), sent("Hvala lijepa", ["hvala"])];
    await setup({ a: existing, b: fullB, pool: "4" });
    const p = provider({ draft: { [A]: [reply(n1, n2)] } });
    await run(p);
    const draft = p.of("draft", A);
    expect(draft.length).toBeGreaterThanOrEqual(1);
    for (const s of existing) expect(draft[0]!.prompt).toContain(s.bs);
  });

  const malformedTails: Array<[string, Sentence]> = [
    ["empty words and empty en (schema-malformed)", { bs: "Hvala vam", en: "", words: [] }],
    ["a C11 error (words text that is no vocab)", sent("Hvala vam", ["nepoznato"])],
  ];
  it.each(malformedTails)(
    "C12-AC-1 longer reply: only the first `missing` are kept and checked; a tail with %s does not fail the skill",
    async (_n, tail) => {
      await setup({ a: existingA, b: fullB, pool: "4" });
      const p = provider({ draft: { [A]: [reply(n1, n2, n3, tail)] } });
      const out = await run(p);
      expect(out.rejected).toBe(false);
      expect(out.result).toEqual({ written: [A], failed: [] });
      expect((await readSkill(A)).sentences).toEqual([...existingA, n1, n2, n3]);
    },
  );

  it("C12-AC-1 the draft prompt names the fixed lesson's Bosnian phrases, an en->bs multiple_choice answer included", async () => {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const skill = makeSkill(A, existingA);
    skill.lessons[0]!.exercises.push({
      id: `${A}-l1-e2`,
      type: "multiple_choice",
      prompt: "Kako se kaže: good day?",
      translationDirection: "en->bs",
      answer: "Dobar dan",
      choices: ["Dobar dan", "Laku noć"],
    } as Skill["lessons"][number]["exercises"][number]);
    await writeFile(skillPath(A), `${JSON.stringify(SkillSchema.parse(skill), null, 2)}\n`);
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] } });
    await run(p);
    const draft = p.of("draft", A);
    expect(draft.length).toBeGreaterThanOrEqual(1);
    expect(draft[0]!.prompt).toContain("Dobar dan");
  });

  /** Draft prompt of skill A whose lesson also holds a listen_choose and two multiple_choice exercises. */
  async function draftPromptWithMixedLesson(): Promise<string> {
    await setup({ a: existingA, b: fullB, pool: "4" });
    const skill = makeSkill(A, existingA);
    type Ex = Skill["lessons"][number]["exercises"][number];
    skill.lessons[0]!.exercises.push(
      {
        id: `${A}-l1-e2`,
        type: "listen_choose",
        prompt: "Slušaj i izaberi",
        targetPhrase: "Tetka Zlatka",
        answer: "Aunt Zlatka Quokka",
        choices: ["Aunt Zlatka Quokka", "Uncle Wombat"],
      } as Ex,
      {
        id: `${A}-l1-e3`,
        type: "multiple_choice",
        prompt: "Prevedi na bosanski",
        answer: "Mačka Pjegavica",
        choices: ["Mačka Pjegavica", "Pas Lutalica"],
      } as Ex,
      {
        id: `${A}-l1-e4`,
        type: "multiple_choice",
        prompt: "Prevedi na engleski",
        translationDirection: "bs->en",
        answer: "Spotted Platypus Tuesday",
        choices: ["Spotted Platypus Tuesday", "Striped Heron"],
      } as Ex,
    );
    await writeFile(skillPath(A), `${JSON.stringify(SkillSchema.parse(skill), null, 2)}\n`);
    const p = provider({ draft: { [A]: [reply(n1, n2, n3)] } });
    await run(p);
    const draft = p.of("draft", A);
    expect(draft.length).toBeGreaterThanOrEqual(1);
    return draft[0]!.prompt;
  }

  it("C12-AC-1 the draft prompt names a listen_choose targetPhrase (Bosnian) and not its English answer", async () => {
    const prompt = await draftPromptWithMixedLesson();
    expect(prompt).toContain("Tetka Zlatka");
    expect(prompt).not.toContain("Aunt Zlatka Quokka");
  });

  it("C12-AC-1 the draft prompt names the Bosnian answer of a multiple_choice with no translationDirection", async () => {
    const prompt = await draftPromptWithMixedLesson();
    expect(prompt).toContain("Mačka Pjegavica");
  });

  it("C12-AC-1 the draft prompt leaves out the English answer of a bs->en multiple_choice", async () => {
    const prompt = await draftPromptWithMixedLesson();
    expect(prompt).not.toContain("Spotted Platypus Tuesday");
  });
});
