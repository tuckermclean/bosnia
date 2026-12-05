import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  real,
  bigint,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { BuiltExercise } from "../services/exercise-templates.js";

export type ExerciseType =
  | "multiple_choice"
  | "word_bank"
  | "match_pairs"
  | "listen_choose"
  | "speak";

export type ReviewStatus = "unreviewed" | "reviewed";

/** Payload stored on each exercise (shape mirrors the content-JSON contract). */
export interface ExercisePayload {
  prompt: string;
  promptEn?: string;
  answer?: string;
  choices?: string[];
  pairs?: { bs: string; en: string }[];
  targetPhrase?: string;
  audio?: { voice: string; url: string }[];
  audioUrl?: string;
  wordAudio?: { text: string; audio: { voice: string; url: string }[] }[];
  translationDirection?: "bs->en" | "en->bs";
  itemIds?: string[];
}

export interface PerWordScore {
  target: string;
  matched: boolean;
  similarity: number;
  heard?: string;
}

// ── Content ────────────────────────────────────────────────────────────
export const courses = pgTable("courses", {
  id: text("id").primaryKey(),
  language: text("language").notNull(),
  title: text("title").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const units = pgTable("units", {
  id: text("id").primaryKey(),
  courseId: text("course_id")
    .notNull()
    .references(() => courses.id),
  level: text("level").notNull(),
  orderIndex: integer("order_index").notNull(),
  title: text("title").notNull(),
  titleEn: text("title_en").notNull(),
  theme: text("theme"),
});

export const skills = pgTable("skills", {
  id: text("id").primaryKey(),
  unitId: text("unit_id")
    .notNull()
    .references(() => units.id),
  orderIndex: integer("order_index").notNull(),
  title: text("title").notNull(),
  titleEn: text("title_en").notNull(),
  grammarTip: text("grammar_tip"),
  reviewStatus: text("review_status").$type<ReviewStatus>().notNull().default("unreviewed"),
});

export const lessons = pgTable("lessons", {
  id: text("id").primaryKey(),
  skillId: text("skill_id")
    .notNull()
    .references(() => skills.id),
  orderIndex: integer("order_index").notNull(),
  title: text("title").notNull(),
});

export const exercises = pgTable("exercises", {
  id: text("id").primaryKey(),
  lessonId: text("lesson_id")
    .notNull()
    .references(() => lessons.id),
  orderIndex: integer("order_index").notNull(),
  type: text("type").$type<ExerciseType>().notNull(),
  payload: jsonb("payload").$type<ExercisePayload>().notNull(),
  reviewStatus: text("review_status").$type<ReviewStatus>().notNull().default("unreviewed"),
});

export type PoolItemKind = "word" | "sentence" | "instruction";

export const poolItems = pgTable("pool_items", {
  id: text("id").primaryKey(),
  skillId: text("skill_id").references(() => skills.id),
  kind: text("kind").$type<PoolItemKind>().notNull(),
  orderIndex: integer("order_index").notNull(),
  bs: text("bs").notNull(),
  en: text("en").notNull(),
  words: jsonb("words").$type<string[]>().notNull().default([]),
  audio: jsonb("audio").$type<{ voice: string; url: string }[]>().notNull().default([]),
  reviewStatus: text("review_status").$type<ReviewStatus>().notNull().default("unreviewed"),
});

// ── Users & auth ───────────────────────────────────────────────────────
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const refreshTokens = pgTable("refresh_tokens", {
  id: text("id").primaryKey(), // == jwt jti
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revoked: boolean("revoked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// ── Progress ───────────────────────────────────────────────────────────
export const userStats = pgTable("user_stats", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  xp: integer("xp").notNull().default(0),
  streak: integer("streak").notNull().default(0),
  hearts: integer("hearts").notNull().default(5),
  heartsUpdatedAt: timestamp("hearts_updated_at", { withTimezone: true }).defaultNow(),
  lastActive: timestamp("last_active", { withTimezone: true }),
});

export const userSkillProgress = pgTable(
  "user_skill_progress",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    skillId: text("skill_id")
      .notNull()
      .references(() => skills.id),
    crownLevel: integer("crown_level").notNull().default(0),
    unlocked: boolean("unlocked").notNull().default(false),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.skillId] }) }),
);

export const lessonAttempts = pgTable("lesson_attempts", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  lessonId: text("lesson_id")
    .notNull()
    .references(() => lessons.id),
  correctCount: integer("correct_count").notNull(),
  total: integer("total").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }).defaultNow(),
});

/** One checked answer. `exercise_id` has no foreign key: sessions store `<sessionId>:<index>` there. */
export const answerResults = pgTable(
  "answer_results",
  {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  exerciseId: text("exercise_id").notNull(),
  sessionId: text("session_id"),
  itemIds: jsonb("item_ids").$type<string[]>().notNull(),
  itemCorrect: jsonb("item_correct").$type<boolean[] | null>(),
  correct: boolean("correct").notNull(),
  answer: jsonb("answer").$type<unknown>(),
  answeredAt: timestamp("answered_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [
    uniqueIndex("answer_results_session_exercise_idx")
      .on(t.sessionId, t.exerciseId)
      .where(sql`${t.sessionId} is not null`),
  ],
);

// ── AI features ────────────────────────────────────────────────────────
export const pronunciationAttempts = pgTable("pronunciation_attempts", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  exerciseId: text("exercise_id"),
  targetPhrase: text("target_phrase").notNull(),
  transcript: text("transcript").notNull(),
  score: integer("score").notNull(),
  perWord: jsonb("per_word").$type<PerWordScore[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const tutorSessions = pgTable("tutor_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  roomName: text("room_name").notNull(),
  // CEFR level ("A1"/"A2"/"B1"/"B2") requested for this session, mirrored onto
  // the LiveKit room metadata that voice-agent/agent.py reads. Nullable: older
  // rows and sessions that didn't specify a level have none.
  level: text("level"),
  startedAt: timestamp("started_at", { withTimezone: true }).defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  durationSec: real("duration_sec"),
});

export const tutorTurns = pgTable("tutor_turns", {
  id: text("id").primaryKey(),
  sessionId: text("session_id")
    .notNull()
    .references(() => tutorSessions.id),
  role: text("role").$type<"tutor" | "learner">().notNull(),
  textBs: text("text_bs").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// ── Learner memory ─────────────────────────────────────────────────────
// One row per user and pool item. item_id has no foreign key: a reseed that
// drops a pool item must not fail on, or delete, a learner's memory.
export const learnerItems = pgTable(
  "learner_items",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    itemId: text("item_id").notNull(),
    strength: integer("strength").notNull(),
    lastSeen: timestamp("last_seen", { withTimezone: true }).notNull(),
    nextDue: timestamp("next_due", { withTimezone: true }).notNull(),
    lastPromoted: text("last_promoted"),
    recent: text("recent").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

// ── Sessions ───────────────────────────────────────────────────────────
/** An adaptive session: the stored plan (with seed and template kinds, never sent to the app) and, once completed, its result. */
export const learningSessions = pgTable(
  "learning_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    skillId: text("skill_id").references(() => skills.id),
    kind: text("kind").$type<"skill" | "practice">().notNull(),
    seed: bigint("seed", { mode: "number" }).notNull(),
    plan: jsonb("plan").$type<BuiltExercise[]>().notNull(),
    result: jsonb("result").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("learning_sessions_user_id_idx").on(t.userId)],
);
