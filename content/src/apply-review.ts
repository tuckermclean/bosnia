/**
 * Stage 5b: apply a native speaker's corrections (filled into the
 * "correction" column of a unit's review-export CSV) back into the
 * generated skill files, then flip that unit's skills from
 * reviewStatus "unreviewed" -> "reviewed" and reassemble course.json.
 *
 * Correction syntax: a plain value corrects the Bosnian text; a value
 * prefixed with "en:" corrects the English gloss instead (e.g. "en:goodbye").
 * Row ids are the same stable ids export-review.ts produced
 * (`<skillId>-vocab-<n>`, `<exerciseId>-pair-<n>`, `<exerciseId>-target`).
 */
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseCsv } from "./csv.js";
import {
  INSTRUCTION_KEYS,
  InstructionsSchema,
  SkillSchema,
  type InstructionKey,
  type Instructions,
  type Skill,
} from "./schema.js";
import { assembleCourse } from "./generate.js";
import { loadCachedBlueprint } from "./blueprint.js";
import { INSTRUCTIONS_PATH, REVIEW_EXPORT_DIR, SKILLS_DIR, skillFilePath } from "./paths.js";

const SKILL_ID_RE = /^(.*-u\d+-s\d+)/;

export interface ApplyReviewResult {
  unitId: string;
  applied: number;
  skillsMarkedReviewed: string[];
}

function extractSkillId(rowId: string): string | undefined {
  return rowId.match(SKILL_ID_RE)?.[1];
}

function applyCorrectionToVocab(skill: Skill, rowId: string, correction: string): boolean {
  const m = rowId.match(/-vocab-(\d+)$/);
  if (!m) return false;
  const item = skill.vocab[Number(m[1]) - 1];
  if (!item) return false;
  if (correction.startsWith("en:")) item.en = correction.slice(3).trim();
  else item.bs = correction.trim();
  return true;
}

function applyCorrectionToSentence(skill: Skill, rowId: string, correction: string): boolean {
  const m = rowId.match(/-sentence-(\d+)$/);
  if (!m) return false;
  const item = skill.sentences?.[Number(m[1]) - 1];
  if (!item) return false;
  if (correction.startsWith("words:")) {
    const words = correction
      .slice("words:".length)
      .split(",")
      .map((w) => w.trim())
      .filter((w) => w !== "");
    if (words.length === 0) return false;
    item.words = words;
  } else if (correction.startsWith("en:")) item.en = correction.slice(3).trim();
  else item.bs = correction.trim();
  return true;
}

function applyCorrectionToPair(skill: Skill, rowId: string, correction: string): boolean {
  const m = rowId.match(/^(.*)-pair-(\d+)$/);
  if (!m) return false;
  const exerciseId = m[1]!;
  const idx = Number(m[2]) - 1;
  for (const lesson of skill.lessons) {
    for (const ex of lesson.exercises) {
      if (ex.id !== exerciseId || ex.type !== "match_pairs") continue;
      const pair = ex.pairs[idx];
      if (!pair) return false;
      if (correction.startsWith("en:")) pair.en = correction.slice(3).trim();
      else pair.bs = correction.trim();
      return true;
    }
  }
  return false;
}

function applyCorrectionToTarget(skill: Skill, rowId: string, correction: string): boolean {
  const m = rowId.match(/^(.*)-target$/);
  if (!m) return false;
  const exerciseId = m[1]!;
  for (const lesson of skill.lessons) {
    for (const ex of lesson.exercises) {
      if (ex.id !== exerciseId) continue;
      if (ex.type === "listen_choose") {
        if (correction.startsWith("en:")) ex.answer = correction.slice(3).trim();
        else ex.targetPhrase = correction.trim();
        return true;
      }
      if (ex.type === "speak") {
        if (correction.startsWith("en:")) return false; // speak has no English field
        ex.targetPhrase = correction.trim();
        return true;
      }
    }
  }
  return false;
}

/** The first unit is the lowest `order` of the blueprint, as assembleCourse puts it first in course.json. */
async function isFirstUnit(unitId: string): Promise<boolean> {
  const blueprint = await loadCachedBlueprint();
  if (!blueprint) return false;
  const first = [...blueprint.units].sort((x, y) => x.order - y.order)[0];
  return first?.id === unitId;
}

export async function applyReview(unitId: string): Promise<ApplyReviewResult> {
  const csvPath = path.join(REVIEW_EXPORT_DIR, `${unitId}.csv`);
  const csvText = await readFile(csvPath, "utf-8");
  const [header, ...dataRows] = parseCsv(csvText);
  if (!header) throw new Error(`${csvPath} is empty`);

  const idIdx = header.indexOf("id");
  const correctionIdx = header.indexOf("correction");
  if (idIdx === -1 || correctionIdx === -1) {
    throw new Error(`${csvPath} is missing an "id" or "correction" column`);
  }

  const skillCache = new Map<string, Skill>();
  const loadSkill = async (skillId: string): Promise<Skill> => {
    const cached = skillCache.get(skillId);
    if (cached) return cached;
    const rawSkill = JSON.parse(await readFile(skillFilePath(skillId), "utf-8"));
    const skill = SkillSchema.parse(rawSkill);
    skillCache.set(skillId, skill);
    return skill;
  };

  // instructions.json is only ever edited, never created, here.
  const instructions: Instructions | undefined = existsSync(INSTRUCTIONS_PATH)
    ? InstructionsSchema.parse(JSON.parse(await readFile(INSTRUCTIONS_PATH, "utf-8")))
    : undefined;
  const instructionsBefore = instructions && JSON.stringify(instructions);

  let applied = 0;
  for (const row of dataRows) {
    const rowId = row[idIdx]?.trim();
    const correction = row[correctionIdx]?.trim();
    if (!rowId || !correction) continue;

    if (rowId.startsWith("instruction-")) {
      const key = rowId.slice("instruction-".length) as InstructionKey;
      if (!instructions) {
        console.warn(`apply-review: no instructions.json, skipping row "${rowId}"`);
      } else if (!INSTRUCTION_KEYS.includes(key)) {
        console.warn(`apply-review: could not locate item for row "${rowId}", skipping`);
      } else {
        if (correction.startsWith("en:")) instructions.items[key].en = correction.slice(3).trim();
        else instructions.items[key].bs = correction.trim();
        applied += 1;
      }
      continue;
    }

    const skillId = extractSkillId(rowId);
    if (!skillId) {
      console.warn(`apply-review: could not derive skill id from row "${rowId}", skipping`);
      continue;
    }
    const skill = await loadSkill(skillId);
    const ok =
      applyCorrectionToVocab(skill, rowId, correction) ||
      applyCorrectionToSentence(skill, rowId, correction) ||
      applyCorrectionToPair(skill, rowId, correction) ||
      applyCorrectionToTarget(skill, rowId, correction);
    if (ok) applied += 1;
    else console.warn(`apply-review: could not locate item for row "${rowId}", skipping`);
  }

  // Every skill belonging to this unit is flipped unreviewed -> reviewed:
  // running apply-review over a unit's export IS the native-speaker sign-off.
  const allSkillFiles = (await readdir(SKILLS_DIR)).filter(
    (f) => f.startsWith(`${unitId}-s`) && f.endsWith(".json"),
  );
  const skillsMarkedReviewed: string[] = [];
  for (const file of allSkillFiles) {
    const skillId = file.replace(/\.json$/, "");
    const skill = await loadSkill(skillId);
    if (skill.reviewStatus !== "reviewed") {
      skill.reviewStatus = "reviewed";
      skillsMarkedReviewed.push(skillId);
    }
  }

  for (const [skillId, skill] of skillCache) {
    await writeFile(skillFilePath(skillId), `${JSON.stringify(skill, null, 2)}\n`, "utf-8");
  }

  if (instructions && (await isFirstUnit(unitId))) {
    instructions.reviewStatus = "reviewed";
  }
  if (instructions && JSON.stringify(instructions) !== instructionsBefore) {
    await writeFile(INSTRUCTIONS_PATH, `${JSON.stringify(instructions, null, 2)}\n`, "utf-8");
  }

  await assembleCourse();

  return { unitId, applied, skillsMarkedReviewed };
}

async function main() {
  const unitId = process.argv[2];
  if (!unitId) {
    console.error("Usage: apply-review <unitId>  (reads content/review-export/<unitId>.csv)");
    process.exitCode = 1;
    return;
  }
  const result = await applyReview(unitId);
  console.log(
    `Applied ${result.applied} correction(s) to unit "${result.unitId}"; newly marked reviewed: ${result.skillsMarkedReviewed.join(", ") || "(none)"}`,
  );
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
