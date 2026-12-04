/**
 * Stage after `generate`: grow each skill's sentence pool (C11) up to
 * POOL_SENTENCES_PER_SKILL (default 24) and write the course's Bosnian
 * instructions once, when `instructions.json` is missing.
 *
 * Append-only: new sentences are appended to a skill file's `sentences`; the
 * existing sentences, vocab and lessons never change, so pool ids stay. A skill
 * that gets sentences becomes `unreviewed` (principle 3). Each skill takes a
 * draft call and a review call (as C04's self-review), with one retry of a
 * failed attempt; a skill that fails twice is left unchanged and reported.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  INSTRUCTION_KEYS,
  InstructionsSchema,
  SkillSchema,
  type Blueprint,
  type Course,
  type Sentence,
  type Skill,
} from "./schema.js";
import { loadCachedBlueprint } from "./blueprint.js";
import { assembleCourse } from "./generate.js";
import { generateJSON, getProvider, hasLiveProvider, type LLMProvider } from "./llm.js";
import { GENERATED_DIR, INSTRUCTIONS_PATH, skillFilePath } from "./paths.js";
import { normalizeWord, validateSentences } from "./validate.js";

const DEFAULT_POOL = 24;

const SYSTEM_PROMPT = `You are a native-level Bosnian curriculum writer for "Ljiljan", a language-learning
app. You write correct, natural, ijekavian standard Bosnian with full diacritics (č ć đ š ž, and the
digraphs dž lj nj). Output strict JSON only, no markdown fences, no commentary.`;

export interface RunGeneratePoolOptions {
  provider?: LLMProvider;
  skillId?: string;
  force?: boolean;
}

export interface GeneratePoolResult {
  written: string[];
  failed: string[];
}

/** POOL_SENTENCES_PER_SKILL, read at call time; throws naming it when invalid. */
function poolTarget(): number {
  const raw = process.env.POOL_SENTENCES_PER_SKILL;
  if (raw === undefined || raw.trim() === "") return DEFAULT_POOL;
  const value = raw.trim();
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`POOL_SENTENCES_PER_SKILL must be a positive integer, got "${raw}"`);
  }
  return Number(value);
}

interface SkillContext {
  level: string;
  theme: string;
  grammarFocus: string;
  earlierVocab: string[];
  skill: Skill;
}

function lessonPhrases(skill: Skill): string[] {
  const out = new Set<string>();
  for (const lesson of skill.lessons) {
    for (const ex of lesson.exercises) {
      if (ex.type === "speak") out.add(ex.targetPhrase);
      else if (ex.type === "listen_choose") {
        out.add(ex.targetPhrase);
        out.add(ex.answer);
      } else if (ex.type === "multiple_choice" && ex.translationDirection === "en->bs") out.add(ex.answer);
      else if (ex.type === "word_bank") out.add(ex.answer);
      else if (ex.type === "match_pairs") for (const p of ex.pairs) out.add(p.bs);
    }
  }
  return [...out];
}

export function buildDraftPrompt(ctx: SkillContext, missing: number): string {
  const { skill } = ctx;
  const vocab = skill.vocab.map((v) => `- ${v.bs} = ${v.en}`).join("\n");
  const existing = (skill.sentences ?? []).map((s) => `- ${s.bs}`).join("\n") || "(none)";
  const earlier = ctx.earlierVocab.length ? ctx.earlierVocab.join(", ") : "(none)";
  const phrases = lessonPhrases(skill).map((p) => `- ${p}`).join("\n") || "(none)";
  const length =
    ctx.level === "A1" ? "2 to 6 words each" : `longer sentences, more than 6 words where natural, suited to ${ctx.level}`;
  return `Write ${missing} NEW example sentences for one skill of a Bosnian course.

Level: ${ctx.level}
Unit theme: ${ctx.theme}
Skill: "${skill.title}" / "${skill.titleEn}" — grammar focus: ${ctx.grammarFocus}

Vocab of this skill (use these texts verbatim):
${vocab}

Vocab of earlier skills (may also appear in sentences): ${earlier}

Existing sentences of this skill (do not repeat any, not even with other case or punctuation):
${existing}

Bosnian phrases of this skill's fixed lesson (you may reuse them, with a gloss):
${phrases}

Rules:
- Exactly ${missing} new sentences, ${length}, in ijekavian standard Bosnian with full diacritics (č ć đ š ž).
- Each has "bs" (the Bosnian), "en" (its natural English translation), and "words": the vocab texts it practises, copied verbatim from the vocab lists above.
- Every vocab word of this skill must appear in at least two sentences (counting the existing ones).
- No duplicates, natural everyday Bosnian only.

Return strict JSON of this shape: {"sentences": [{"bs": "...", "en": "...", "words": ["..."]}]}`;
}

export function buildReviewPrompt(ctx: SkillContext, draft: Sentence[]): string {
  const vocab = ctx.skill.vocab.map((v) => `- ${v.bs} = ${v.en}`).join("\n");
  return `Review the following new Bosnian example sentences for the skill "${ctx.skill.title}" / "${ctx.skill.titleEn}" (${ctx.level}, grammar focus: ${ctx.grammarFocus}) and fix any problems in place: (a) translation accuracy bs<->en, (b) natural, grammatically correct ijekavian standard Bosnian with proper diacritics, (c) "words" must copy vocab texts verbatim from the vocab below (or from earlier skills), (d) no duplicates, (e) every vocab word in at least two sentences.
Keep the same number of sentences. Return the corrected list in the exact same shape: {"sentences": [{"bs", "en", "words"}]}.

Vocab (verbatim):
${vocab}

${JSON.stringify({ sentences: draft }, null, 2)}`;
}

export function buildInstructionsPrompt(): string {
  return `Write the exercise instructions of a Bosnian course for English-speaking learners.
Give one short Bosnian imperative with its English for each of these seven keys: ${INSTRUCTION_KEYS.join(", ")}.
Meanings: translate = translate a word; translate_sentence = translate a sentence; choose_word = choose the right word; listen = listen and choose; match = match the pairs; build = build the sentence from the words; say = say it aloud.
Use ijekavian standard Bosnian with full diacritics (č ć đ š ž), imperative form (e.g. "Prevedi"), and short English (e.g. "Translate").

Return strict JSON of this shape: {${INSTRUCTION_KEYS.map((k) => `"${k}": {"bs": "...", "en": "..."}`).join(", ")}}`;
}

/** Read the reply, drop repeats (of existing sentences or within the list), keep the first `missing`, then check only those. */
function parseKept(existing: Sentence[], missing: number): (raw: unknown) => Sentence[] {
  return (raw) => {
    if (!raw || typeof raw !== "object" || !Array.isArray((raw as { sentences?: unknown }).sentences)) {
      throw new Error('reply is not {"sentences": [...]}');
    }
    const seen = new Set(existing.map((s) => normalizeWord(s.bs)));
    const cut: unknown[] = [];
    for (const item of (raw as { sentences: unknown[] }).sentences) {
      const bs = item && typeof item === "object" ? (item as { bs?: unknown }).bs : undefined;
      if (typeof bs !== "string") throw new Error("a sentence has no Bosnian text");
      const key = normalizeWord(bs);
      if (seen.has(key)) continue;
      seen.add(key);
      cut.push(item);
      if (cut.length === missing) break;
    }
    return SkillSchema.shape.sentences
      .unwrap()
      .parse(cut)
      .map((s) => ({ bs: s.bs, en: s.en, words: s.words }));
  };
}

export async function runGeneratePool(options: RunGeneratePoolOptions = {}): Promise<GeneratePoolResult> {
  const target = poolTarget();
  const blueprint: Blueprint | undefined = await loadCachedBlueprint();
  if (!blueprint) throw new Error("No blueprint found. Run the blueprint and generate stages first.");

  const units = [...blueprint.units].sort((a, b) => a.order - b.order);
  const ordered = units.flatMap((u) =>
    [...u.skills].sort((a, b) => a.order - b.order).map((s) => ({ unit: u, bp: s })),
  );
  if (options.skillId !== undefined && !ordered.some((o) => o.bp.id === options.skillId)) {
    throw new Error(`Unknown skill "${options.skillId}"`);
  }

  const skills = new Map<string, Skill>();
  for (const { bp } of ordered) {
    const file = skillFilePath(bp.id);
    if (!existsSync(file)) throw new Error(`Missing generated skill file for "${bp.id}" — run generate first.`);
    skills.set(bp.id, SkillSchema.parse(JSON.parse(await readFile(file, "utf-8"))));
  }

  const provider = options.provider ?? getProvider();
  const written: string[] = [];
  const failed: string[] = [];

  const courseWith = (candidate: Skill): Course =>
    ({
      language: "bs",
      units: units.map((u) => ({
        id: u.id,
        level: u.level,
        order: u.order,
        title: u.title,
        titleEn: u.titleEn,
        theme: u.theme,
        skills: [...u.skills]
          .sort((a, b) => a.order - b.order)
          .map((s) => (s.id === candidate.id ? candidate : skills.get(s.id)!)),
      })),
    }) as Course;

  const attempt = async (ctx: SkillContext, missing: number): Promise<Sentence[]> => {
    const existing = ctx.skill.sentences ?? [];
    const check = (kept: Sentence[]): void => {
      const issues = validateSentences(courseWith({ ...ctx.skill, sentences: [...existing, ...kept] }), ctx.skill.id)
        .filter((i) => i.level === "error");
      if (issues.length) throw new Error(issues.map((i) => i.message).join("; "));
    };
    const opts = { system: SYSTEM_PROMPT, maxTokens: 8192 };

    const draft = await generateJSON(provider, buildDraftPrompt(ctx, missing), parseKept(existing, missing), opts);
    if (draft.length === 0) throw new Error("the draft has no new sentence");
    check(draft);

    try {
      const reviewed = await generateJSON(provider, buildReviewPrompt(ctx, draft), parseKept(existing, missing), opts);
      if (reviewed.length === 0) throw new Error("the review has no sentence");
      check(reviewed);
      return reviewed;
    } catch {
      return draft; // review is best-effort: keep the validated draft
    }
  };

  for (const { unit, bp } of ordered) {
    if (options.skillId !== undefined && bp.id !== options.skillId) continue;
    const skill = skills.get(bp.id)!;
    const have = skill.sentences?.length ?? 0;
    const missing = options.force ? target : target - have;
    if (missing <= 0) continue;

    const idx = ordered.findIndex((o) => o.bp.id === bp.id);
    const ctx: SkillContext = {
      level: unit.level,
      theme: unit.theme,
      grammarFocus: bp.grammarFocus,
      earlierVocab: ordered.slice(0, idx).flatMap((o) => skills.get(o.bp.id)!.vocab.map((v) => v.bs)),
      skill,
    };

    let kept: Sentence[] | undefined;
    for (let i = 0; i < 2 && !kept; i += 1) {
      try {
        kept = await attempt(ctx, missing);
      } catch (err) {
        console.error(`[generate-pool] ${bp.id}: attempt ${i + 1} failed: ${(err as Error).message}`);
      }
    }
    if (!kept) {
      failed.push(bp.id);
      continue;
    }

    // Append to the file as it is now; nothing else in it changes.
    const file = skillFilePath(bp.id);
    const onDisk = SkillSchema.parse(JSON.parse(await readFile(file, "utf-8")));
    const next: Skill = { ...onDisk, reviewStatus: "unreviewed", sentences: [...(onDisk.sentences ?? []), ...kept] };
    await writeFile(file, `${JSON.stringify(next, null, 2)}\n`, "utf-8");
    skills.set(bp.id, next);
    written.push(bp.id);
  }

  if (!existsSync(INSTRUCTIONS_PATH)) {
    let ok = false;
    for (let i = 0; i < 2 && !ok; i += 1) {
      try {
        const items = await generateJSON(
          provider,
          buildInstructionsPrompt(),
          (raw) => InstructionsSchema.parse({ reviewStatus: "unreviewed", items: raw }),
          { system: SYSTEM_PROMPT, maxTokens: 8192 },
        );
        await mkdir(GENERATED_DIR, { recursive: true });
        await writeFile(INSTRUCTIONS_PATH, `${JSON.stringify(items, null, 2)}\n`, "utf-8");
        ok = true;
      } catch (err) {
        console.error(`[generate-pool] instructions: attempt ${i + 1} failed: ${(err as Error).message}`);
      }
    }
    if (!ok) failed.push("instructions");
  }

  await assembleCourse();
  console.log(
    `Generate-pool complete: ${written.length} skill(s) written, ${failed.length} failed${failed.length ? ` (${failed.join(", ")})` : ""}.`,
  );
  return { written, failed };
}

async function main() {
  if (!hasLiveProvider()) {
    console.error("generate-pool needs a provider key: set ANTHROPIC_API_KEY or OPENAI_API_KEY.");
    process.exitCode = 1;
    return;
  }
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const skillId = args.find((a) => !a.startsWith("--"));
  const result = await runGeneratePool({ force, skillId });
  if (result.failed.length > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
