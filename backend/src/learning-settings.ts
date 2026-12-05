import { z } from "zod";

// Learning settings. The caller passes the environment; this module reads no
// process.env and does not import env.ts. An unset or empty variable takes its
// default; any other invalid value throws an Error naming the variable.

export interface LearningSettings {
  lessonMode: "fixed" | "sessions";
  sessionLength: number;
  reviewShare: number;
  newItems: number;
  completeSessions: number;
  memoryScheme: "leitner";
  leitnerIntervalsDays: number[];
}

const blankToUndefined = (v: unknown) => (v === "" || v === undefined ? undefined : v);

function whole(min: number, max: number, fallback: number) {
  return z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(/^\d+$/, "expected a whole number")
      .transform(Number)
      .refine((n) => n >= min && n <= max, `expected a whole number from ${min} to ${max}`)
      .default(fallback),
  );
}

const share = z.preprocess(
  blankToUndefined,
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "expected a number from 0 to 1")
    .transform(Number)
    .refine((n) => n >= 0 && n <= 1, "expected a number from 0 to 1")
    .default(0.25),
);

const intervals = z.preprocess(
  blankToUndefined,
  z
    .string()
    .transform((s) => s.split(",").map((p) => p.trim()))
    .refine(
      (parts) => parts.length === 5 && parts.every((p) => /^\d+$/.test(p)),
      "expected exactly five comma-separated non-negative whole numbers",
    )
    .transform((parts) => parts.map(Number))
    .default([0, 1, 3, 7, 16]),
);

const schema = z.object({
  LESSON_MODE: z.preprocess(blankToUndefined, z.enum(["fixed", "sessions"]).default("fixed")),
  SESSION_LENGTH: whole(4, 30, 12),
  SESSION_REVIEW_SHARE: share,
  SESSION_NEW_ITEMS: whole(1, 10, 4),
  SKILL_COMPLETE_SESSIONS: whole(1, 10, 2),
  MEMORY_SCHEME: z.preprocess(blankToUndefined, z.enum(["leitner"]).default("leitner")),
  LEITNER_INTERVALS_DAYS: intervals,
});

export function loadLearningSettings(env: Record<string, string | undefined>): LearningSettings {
  const raw: Record<string, string | undefined> = {};
  for (const key of Object.keys(schema.shape)) raw[key] = env[key];
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`);
    throw new Error(`Invalid learning settings: ${problems.join("; ")}`);
  }
  const d = result.data;
  return {
    lessonMode: d.LESSON_MODE,
    sessionLength: d.SESSION_LENGTH,
    reviewShare: d.SESSION_REVIEW_SHARE,
    newItems: d.SESSION_NEW_ITEMS,
    completeSessions: d.SKILL_COMPLETE_SESSIONS,
    memoryScheme: d.MEMORY_SCHEME,
    leitnerIntervalsDays: d.LEITNER_INTERVALS_DAYS,
  };
}
