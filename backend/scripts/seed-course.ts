#!/usr/bin/env tsx
/**
 * Seed the DB with the canonical course content produced by the `content` package.
 *
 * Reads:
 *   ../content/generated/course.json      (required — logs and exits cleanly if absent)
 *   ../content/audio-out/manifest.json    (optional — audioHash -> {url,text,voice})
 *
 * The actual DB-writing logic lives in the exported `seedCourse()` function so it
 * can be reused directly (e.g. from integration tests) without shelling out to this
 * script or re-reading files from disk. This file is just the CLI entrypoint: read
 * JSON off disk, open a DB handle, call `seedCourse`, report, close.
 *
 * The manifest maps audioHash -> {url,text,voice}; url is a file name or a placeholder.
 * Per exercise with an audioHash hit, the payload carries `audio: [{voice,url}, ...]`:
 * the audioHash entry's voice first, then every other manifest entry with the same text
 * and another voice, ordered by voice id. `audioUrl` is the first entry's url. No hit,
 * no `audio` and no `audioUrl`.
 * Per multiple_choice, word_bank and match_pairs exercise, the payload also carries
 * `wordAudio: [{text, audio: [{voice,url}, ...]}, ...]`: one item per distinct string
 * (prompt then choices, unless bs->en; choices then answer; each pair's bs) whose exact
 * text is in the manifest, one entry per voice ordered by voice id. None matches, no key.
 *
 * Audio URLs: `AUDIO_BASE_URL` (env) is the address the synthesized files are
 * served from; unset or empty, every exercise keeps a `PLACEHOLDER://` url.
 *
 * Pool items: one `pool_items` row per vocab item, sentence and instruction of the course
 * (ids `<skillId>-vocab-<n>`, `<skillId>-sentence-<n>`, `instruction-<key>`), upserted with every
 * column set; rows the course no longer has are deleted. A sentence's `words` are the pool ids of
 * the vocab items its texts name (normalised; own skill first, then the nearest earlier skill).
 * An item's `audio` is ordered like an exercise's, found by its exact `bs` text in the same by-text
 * manifest index; instructions get none.
 *
 * Idempotent: every row is upserted by id, so reruns after content regeneration
 * (or partial-content dev iterations) are safe.
 *
 * Run with: npx tsx scripts/seed-course.ts   (or `npm run seed --workspace @bosanski/backend`)
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inArray } from "drizzle-orm";
import { createDbHandle } from "../src/db/client.js";
import type { Db } from "../src/db/client.js";
import { courses, exercises, lessons, poolItems, skills, units } from "../src/db/schema.js";
import type { ExercisePayload, ExerciseType, ReviewStatus } from "../src/db/schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// In the monorepo checkout (this file run via `tsx` from `backend/scripts/`),
// `content/` is a sibling of `backend/`, so the default two-levels-up resolution
// holds. That relative distance changes once this file is compiled to
// `backend/dist/scripts/seed-course.js` and run from a container image (see
// `backend/Dockerfile`), where `content/generated` + `content/audio-out` are
// baked in at a fixed, deployment-chosen path instead. CONTENT_DIR lets the
// image (or any other non-standard layout) override the base directory
// without touching this default for local dev/tests.
const CONTENT_DIR = process.env.CONTENT_DIR
  ? path.resolve(process.env.CONTENT_DIR)
  : path.resolve(__dirname, "../../content");
const COURSE_JSON_PATH = path.join(CONTENT_DIR, "generated/course.json");
const AUDIO_MANIFEST_PATH = path.join(CONTENT_DIR, "audio-out/manifest.json");

// The content package's course.json has no top-level id/title (just `language`
// + `units`) — this backend assigns the single canonical course its identity.
export const COURSE_ID = "bs-a1-b2";
export const COURSE_TITLE = "Bosnian A1–B2";

export interface RawExercise {
  id: string;
  type: ExerciseType;
  prompt: string;
  promptEn?: string;
  translationDirection?: "bs->en" | "en->bs";
  answer?: string;
  choices?: string[];
  pairs?: { bs: string; en: string }[];
  targetPhrase?: string;
  audioHash?: string;
}
export interface RawLesson {
  id: string;
  order: number;
  title: string;
  exercises: RawExercise[];
}
export interface RawSkill {
  id: string;
  order: number;
  title: string;
  titleEn: string;
  grammarTip: string;
  reviewStatus: ReviewStatus;
  lessons: RawLesson[];
  vocab?: { bs: string; en: string; audioHash?: string }[];
  sentences?: { bs: string; en: string; words: string[]; audioHash?: string }[];
}
export interface RawUnit {
  id: string;
  level: string;
  order: number;
  title: string;
  titleEn: string;
  theme: string;
  skills: RawSkill[];
}
export interface RawCourse {
  language: string;
  units: RawUnit[];
  instructions?: { reviewStatus: ReviewStatus; items: Record<string, { bs: string; en: string }> };
}

// C11's INSTRUCTION_KEYS order (content/src/schema.ts; the backend does not import content/).
const INSTRUCTION_KEYS = ["translate", "translate_sentence", "choose_word", "listen", "match", "build", "say"] as const;

export interface AudioManifestEntry {
  url: string;
  text: string;
  voice: string;
}
export type AudioManifest = Record<string, AudioManifestEntry>;

export interface SeedCourseOptions {
  audioBaseUrl?: string;
}

export interface SeedCourseResult {
  unitCount: number;
  skillCount: number;
  lessonCount: number;
  exerciseCount: number;
  audioHits: number;
  audioMisses: number;
  poolItems: number;
}

function resolveAudioUrl(url: string, base: string | undefined): string {
  if (url.startsWith("PLACEHOLDER://") || /^https?:\/\//i.test(url)) return url;
  const name = url.split("/").filter(Boolean).pop() ?? url;
  const root = (base ?? "").replace(/\/+$/, "");
  return root ? `${root}/${name}` : `PLACEHOLDER://${name}`;
}

/** Trim, lower-case, strip leading/trailing punctuation, collapse inner whitespace. */
function normaliseItemText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[.,!?;:…"'„“”]+|[.,!?;:…"'„“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Pool ids (`<skillId>-vocab-<n>`) of the skill's vocab items an exercise exercises, in vocab order. */
function matchItemIds(skill: RawSkill, ex: RawExercise): string[] {
  const vocab = skill.vocab ?? [];
  if (vocab.length === 0) return [];
  let side: "bs" | "en" = "bs";
  let targets: (string | undefined)[] = [];
  if (ex.type === "multiple_choice") {
    side = ex.translationDirection === "bs->en" ? "en" : "bs";
    targets = [ex.answer];
  } else if (ex.type === "match_pairs") {
    targets = (ex.pairs ?? []).map((p) => p.bs);
  } else if (ex.type === "word_bank") {
    targets = [ex.answer];
  } else if (ex.type === "listen_choose" || ex.type === "speak") {
    targets = [ex.targetPhrase];
  }
  const wanted = new Set(targets.filter((t): t is string => typeof t === "string").map(normaliseItemText));
  const ids: string[] = [];
  vocab.forEach((v, i) => {
    if (wanted.has(normaliseItemText(v[side]))) ids.push(`${skill.id}-vocab-${i + 1}`);
  });
  return ids;
}

// Same rule as C11's `normalizeWord` (content/src/validate.ts): whitespace is part of the edge class.
const EDGE_PUNCT = /^[.,!?;:…"'„“”\s]+|[.,!?;:…"'„“”\s]+$/g;
function normalizeText(t: string): string {
  return t.trim().toLowerCase().replace(EDGE_PUNCT, "").replace(/\s+/g, " ");
}

async function readJson<T>(filePath: string): Promise<T | undefined> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * Upsert a parsed `course.json` (plus optional audio manifest) into the DB. Pure
 * DB-writing logic — no file I/O, no DB-handle lifecycle — so callers (the CLI
 * below, or tests that want to seed real generated content into a `createTestDb()`)
 * own how the `db` and source JSON are obtained. Idempotent via onConflictDoUpdate.
 */
export async function seedCourse(
  db: Db,
  course: RawCourse,
  manifest: AudioManifest = {},
  options: SeedCourseOptions = {},
): Promise<SeedCourseResult> {
  await db
    .insert(courses)
    .values({ id: COURSE_ID, language: course.language, title: COURSE_TITLE })
    .onConflictDoUpdate({
      target: courses.id,
      set: { language: course.language, title: COURSE_TITLE },
    });

  let unitCount = 0;
  let skillCount = 0;
  let lessonCount = 0;
  let exerciseCount = 0;
  let audioHits = 0;
  let audioMisses = 0;

  // Manifest entries grouped by text, each group ordered by voice id, built once per seed.
  const byText = new Map<string, [string, AudioManifestEntry][]>();
  for (const [hash, e] of Object.entries(manifest)) {
    const group = byText.get(e.text);
    if (group) group.push([hash, e]);
    else byText.set(e.text, [[hash, e]]);
  }
  for (const group of byText.values()) {
    group.sort(([, a], [, b]) => (a.voice < b.voice ? -1 : a.voice > b.voice ? 1 : 0));
  }

  for (const unit of course.units) {
    await db
      .insert(units)
      .values({
        id: unit.id,
        courseId: COURSE_ID,
        level: unit.level,
        orderIndex: unit.order,
        title: unit.title,
        titleEn: unit.titleEn,
        theme: unit.theme,
      })
      .onConflictDoUpdate({
        target: units.id,
        set: {
          courseId: COURSE_ID,
          level: unit.level,
          orderIndex: unit.order,
          title: unit.title,
          titleEn: unit.titleEn,
          theme: unit.theme,
        },
      });
    unitCount++;

    for (const skill of unit.skills) {
      await db
        .insert(skills)
        .values({
          id: skill.id,
          unitId: unit.id,
          orderIndex: skill.order,
          title: skill.title,
          titleEn: skill.titleEn,
          grammarTip: skill.grammarTip,
          reviewStatus: skill.reviewStatus,
        })
        .onConflictDoUpdate({
          target: skills.id,
          set: {
            unitId: unit.id,
            orderIndex: skill.order,
            title: skill.title,
            titleEn: skill.titleEn,
            grammarTip: skill.grammarTip,
            reviewStatus: skill.reviewStatus,
          },
        });
      skillCount++;

      for (const lesson of skill.lessons) {
        await db
          .insert(lessons)
          .values({ id: lesson.id, skillId: skill.id, orderIndex: lesson.order, title: lesson.title })
          .onConflictDoUpdate({
            target: lessons.id,
            set: { skillId: skill.id, orderIndex: lesson.order, title: lesson.title },
          });
        lessonCount++;

        for (const [idx, ex] of lesson.exercises.entries()) {
          let audioUrl: string | undefined;
          let audio: { voice: string; url: string }[] | undefined;
          if (ex.audioHash) {
            const entry = manifest[ex.audioHash];
            if (entry) {
              const others = (byText.get(entry.text) ?? []).filter(
                ([hash, e]) => hash !== ex.audioHash && e.voice !== entry.voice,
              );
              audio = [
                { voice: entry.voice, url: resolveAudioUrl(entry.url, options.audioBaseUrl) },
                ...others.map(([, e]) => ({
                  voice: e.voice,
                  url: resolveAudioUrl(e.url, options.audioBaseUrl),
                })),
              ];
              audioUrl = audio[0]!.url;
              audioHits++;
            } else {
              audioMisses++;
            }
          }

          let wordAudio: { text: string; audio: { voice: string; url: string }[] }[] | undefined;
          let candidates: (string | undefined)[] = [];
          if (ex.type === "multiple_choice") {
            candidates = [ex.prompt, ...(ex.translationDirection === "bs->en" ? [] : ex.choices ?? [])];
          } else if (ex.type === "word_bank") {
            candidates = [...(ex.choices ?? []), ex.answer];
          } else if (ex.type === "match_pairs") {
            candidates = (ex.pairs ?? []).map((p) => p.bs);
          }
          const seenWords = new Set<string>();
          for (const text of candidates) {
            if (text === undefined || seenWords.has(text)) continue;
            seenWords.add(text);
            const group = byText.get(text);
            if (!group) continue;
            const perVoice: { voice: string; url: string }[] = [];
            for (const [, e] of group) {
              if (perVoice.some((a) => a.voice === e.voice)) continue;
              perVoice.push({ voice: e.voice, url: resolveAudioUrl(e.url, options.audioBaseUrl) });
            }
            (wordAudio ??= []).push({ text, audio: perVoice });
          }

          const payload: ExercisePayload = {
            prompt: ex.prompt,
            promptEn: ex.promptEn,
            answer: ex.answer,
            choices: ex.choices,
            pairs: ex.pairs,
            targetPhrase: ex.targetPhrase,
            ...(audio ? { audio } : {}),
            audioUrl,
            ...(wordAudio ? { wordAudio } : {}),
            translationDirection: ex.translationDirection,
            itemIds: matchItemIds(skill, ex),
          };

          await db
            .insert(exercises)
            .values({
              id: ex.id,
              lessonId: lesson.id,
              orderIndex: idx,
              type: ex.type,
              payload,
              reviewStatus: skill.reviewStatus,
            })
            .onConflictDoUpdate({
              target: exercises.id,
              set: {
                lessonId: lesson.id,
                orderIndex: idx,
                type: ex.type,
                payload,
                reviewStatus: skill.reviewStatus,
              },
            });
          exerciseCount++;
        }
      }
    }
  }

  // ── Pool items ──
  type PoolRow = typeof poolItems.$inferInsert;
  const poolRows: PoolRow[] = [];
  const audioFor = (bs: string, audioHash: string | undefined): { voice: string; url: string }[] => {
    const group = byText.get(bs) ?? [];
    const first = audioHash ? manifest[audioHash] : undefined;
    const out: { voice: string; url: string }[] = [];
    if (first) out.push({ voice: first.voice, url: resolveAudioUrl(first.url, options.audioBaseUrl) });
    for (const [hash, e] of group) {
      if (first) {
        // As an exercise gets (B22): every other-voice entry for the text, in manifest order.
        if (hash === audioHash || e.voice === first.voice) continue;
      } else if (out.some((a) => a.voice === e.voice)) continue;
      out.push({ voice: e.voice, url: resolveAudioUrl(e.url, options.audioBaseUrl) });
    }
    return out;
  };
  const earlierVocab: Map<string, string>[] = []; // normalised text -> first pool id, per skill in course order
  for (const unit of course.units) {
    for (const skill of unit.skills) {
      const own = new Map<string, string>();
      for (const [i, v] of (skill.vocab ?? []).entries()) {
        const id = `${skill.id}-vocab-${i + 1}`;
        const key = normalizeText(v.bs);
        if (!own.has(key)) own.set(key, id);
        poolRows.push({
          id,
          skillId: skill.id,
          kind: "word",
          orderIndex: i + 1,
          bs: v.bs,
          en: v.en,
          words: [],
          audio: audioFor(v.bs, v.audioHash),
          reviewStatus: skill.reviewStatus,
        });
      }
      earlierVocab.push(own);
      const scopes = [own, ...earlierVocab.slice(0, -1).reverse()];
      for (const [i, sen] of (skill.sentences ?? []).entries()) {
        const words: string[] = [];
        for (const text of sen.words) {
          const key = normalizeText(text);
          const id = scopes.map((m) => m.get(key)).find((x) => x !== undefined);
          if (id !== undefined && !words.includes(id)) words.push(id);
        }
        poolRows.push({
          id: `${skill.id}-sentence-${i + 1}`,
          skillId: skill.id,
          kind: "sentence",
          orderIndex: i + 1,
          bs: sen.bs,
          en: sen.en,
          words,
          audio: audioFor(sen.bs, sen.audioHash),
          reviewStatus: skill.reviewStatus,
        });
      }
    }
  }
  if (course.instructions) {
    for (const [i, key] of INSTRUCTION_KEYS.entries()) {
      const item = course.instructions.items[key];
      if (!item) continue;
      poolRows.push({
        id: `instruction-${key}`,
        skillId: null,
        kind: "instruction",
        orderIndex: i + 1,
        bs: item.bs,
        en: item.en,
        words: [],
        audio: [],
        reviewStatus: course.instructions.reviewStatus,
      });
    }
  }
  for (const row of poolRows) {
    const { id, ...set } = row;
    await db.insert(poolItems).values(row).onConflictDoUpdate({ target: poolItems.id, set });
  }
  const keep = new Set(poolRows.map((r) => r.id));
  const stale = (await db.select({ id: poolItems.id }).from(poolItems))
    .map((r) => r.id)
    .filter((id) => !keep.has(id));
  for (let i = 0; i < stale.length; i += 1000) {
    await db.delete(poolItems).where(inArray(poolItems.id, stale.slice(i, i + 1000)));
  }

  return { unitCount, skillCount, lessonCount, exerciseCount, audioHits, audioMisses, poolItems: poolRows.length };
}

async function main(): Promise<void> {
  const course = await readJson<RawCourse>(COURSE_JSON_PATH);
  if (!course) {
    console.log(
      `[seed-course] No course JSON found at ${COURSE_JSON_PATH} — nothing to seed. ` +
        `Run the content pipeline (\`npm run --workspace content ...\`) first.`,
    );
    return;
  }

  const manifest = (await readJson<AudioManifest>(AUDIO_MANIFEST_PATH)) ?? {};
  if (Object.keys(manifest).length === 0) {
    console.log(
      `[seed-course] No audio manifest found at ${AUDIO_MANIFEST_PATH} — seeding without audioUrl. ` +
        `Re-run after audio synthesis to backfill.`,
    );
  }

  const { db, initSchema, close } = createDbHandle();
  await initSchema();

  const result = await seedCourse(db, course, manifest, {
    audioBaseUrl: process.env.AUDIO_BASE_URL,
  });

  console.log(
    `[seed-course] Seeded course "${COURSE_ID}": ${result.unitCount} units, ${result.skillCount} skills, ` +
      `${result.lessonCount} lessons, ${result.exerciseCount} exercises ` +
      `(audio: ${result.audioHits} matched, ${result.audioMisses} missing from manifest).`,
  );

  await close();
}

// Only run the CLI when this file is the actual entrypoint (`tsx
// scripts/seed-course.ts`, `npm run seed`, or the compiled `dist/scripts/
// seed-course.js` invoked directly) — NOT when `seedCourse`/`COURSE_ID`/etc.
// are imported as a library (by `src/auto-seed.ts` or by tests), which would
// otherwise trigger a redundant full seed run against a throwaway DB as an
// import side effect on every such import.
const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main().catch((err) => {
    console.error("[seed-course] Failed:", err);
    process.exit(1);
  });
}
