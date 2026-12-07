/**
 * Shared types for the Ljiljan backend API contract.
 * Mirrors the actual Fastify route responses in `/backend/src/routes/*` and
 * the Drizzle row shapes in `/backend/src/db/schema.ts` — kept in sync by
 * hand since the app doesn't share a package boundary with the backend.
 */

// ── Auth ────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface MeResponse {
  user: User;
}

// ── Content: courses → units → skills → lessons ────────────────────────
// Wire shapes for `GET /api/courses` (see backend/src/routes/courses.ts).

export interface LessonSummary {
  id: string;
  title: string;
  orderIndex: number;
}

export type ReviewStatus = 'unreviewed' | 'reviewed';

export interface SkillSummary {
  id: string;
  title: string;
  titleEn: string;
  grammarTip: string | null;
  orderIndex: number;
  reviewStatus: ReviewStatus;
  unlocked: boolean;
  crownLevel: number;
  lessons: LessonSummary[];
}

export interface UnitSummary {
  id: string;
  level: string;
  title: string;
  titleEn: string;
  theme: string | null;
  orderIndex: number;
  skills: SkillSummary[];
}

export interface Course {
  id: string;
  language: string;
  title: string;
  units: UnitSummary[];
}

/** How a skill is opened: a fixed first lesson, or a server-side session. */
export type LessonMode = 'fixed' | 'sessions';

export interface CoursesResponse {
  courses: Course[];
  lessonMode?: LessonMode;
}

// ── Sessions (B31) ───────────────────────────────────────────────────────

export interface SessionExercise {
  id: string;
  index: number;
  type: ExerciseType;
  payload: ExercisePayload;
  itemIds: string[];
}

export interface SessionAnswerGrade {
  index: number;
  correct: boolean;
}

export interface Session {
  id: string;
  kind: string;
  skillId: string | null;
  reviewStatus: 'reviewed' | 'unreviewed';
  exercises: SessionExercise[];
  answers: SessionAnswerGrade[];
  completedAt: string | null;
}

export interface SessionResponse {
  session: Session;
}

export type SessionAnswer =
  | { choice: string }
  | { tiles: string[] }
  | { attempts: ExercisePair[] }
  | Record<string, never>;

export interface SessionAnswerRequest {
  index: number;
  answer: SessionAnswer;
}

export interface SessionAnswerResponse {
  correct: boolean;
  /** The answer string, the pairs, or the target phrase, by exercise type. */
  expected: unknown;
}

export interface SkillSessionProgress {
  wordsLearned: number;
  wordsTotal: number;
  sessionsPassed: number;
  sessionsRequired: number;
}

export interface SessionCompleteResponse {
  stats: UserStats;
  passed: boolean;
  correct: number;
  wrong: number;
  total: number;
  skillComplete: boolean;
  /** null for a practice session (it has no skill). */
  crownLevel: number | null;
  unlockedSkillIds: string[];
  /** The skill's progress toward completion; null for a practice session, absent from an older server. */
  progress?: SkillSessionProgress | null;
}

// ── Lessons & exercises ──────────────────────────────────────────────────
// `GET /api/lessons/:id` returns `{ lesson, exercises }`, not a merged object.

export type ExerciseType =
  | 'multiple_choice'
  | 'word_bank'
  | 'match_pairs'
  | 'listen_choose'
  | 'speak';

export type TranslationDirection = 'bs->en' | 'en->bs';

export interface ExercisePair {
  bs: string;
  en: string;
}

/** The JSON payload stored per-exercise (`exercises.payload` column). */
export interface ExercisePayload {
  prompt: string;
  promptEn?: string;
  answer?: string;
  choices?: string[];
  pairs?: ExercisePair[];
  targetPhrase?: string;
  /** Vocabulary item ids the exercise tests (seeded server-side). */
  itemIds?: string[];
  /** May be a real `https://` URL or a `PLACEHOLDER://…` sentinel when no
   * Azure TTS key is configured server-side — treat as non-playable. */
  audioUrl?: string;
  /** Reference audio per voice; entries may be `PLACEHOLDER://…` sentinels. */
  audio?: { voice: string; url: string }[];
  /** Reference audio per Bosnian string of the exercise (prompt, choices, answer, pairs); entries may be placeholders. */
  wordAudio?: { text: string; audio: { voice: string; url: string }[] }[];
  translationDirection?: TranslationDirection;
}

export interface Exercise {
  id: string;
  lessonId: string;
  orderIndex: number;
  type: ExerciseType;
  payload: ExercisePayload;
  reviewStatus: ReviewStatus;
}

export interface LessonMeta {
  id: string;
  title: string;
  skillId: string;
  orderIndex: number;
}

export interface LessonResponse {
  lesson: LessonMeta;
  exercises: Exercise[];
}

// ── Progress ────────────────────────────────────────────────────────────
// Raw `user_stats` / `user_skill_progress` row shapes.

export interface UserStats {
  userId: string;
  xp: number;
  streak: number;
  hearts: number;
  heartsUpdatedAt: string | null;
  lastActive: string | null;
}

export interface SkillProgress {
  userId: string;
  skillId: string;
  crownLevel: number;
  unlocked: boolean;
}

export interface ProgressResponse {
  stats: UserStats;
  skillProgress: SkillProgress[];
  sessionProgress?: ({ skillId: string } & SkillSessionProgress)[];
}

export interface LessonCompleteRequest {
  lessonId: string;
  correctCount: number;
  total: number;
}

export interface AnswerRequest {
  exerciseId: string;
  correct: boolean;
}

export interface AnswerResponse {
  recorded: true;
}

export interface LessonCompleteResponse {
  stats: UserStats;
  unlockedSkillIds: string[];
}

// ── Pronunciation ───────────────────────────────────────────────────────

export interface PerWordScore {
  target: string;
  matched: boolean;
  similarity: number;
  heard?: string;
}

export interface PronunciationResult {
  score: number;
  perWord: PerWordScore[];
  transcript: string;
}

// ── Voice tutor ─────────────────────────────────────────────────────────

export interface TutorSessionResponse {
  /** Present once the backend's `/tutor/session` route returns it; used for a
   * future session-end/turns call. Optional for backward compatibility with
   * deployments that haven't rolled out that field yet. */
  sessionId?: string;
  roomName: string;
  token: string;
  url: string;
}

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2';

export interface TutorSessionRequest {
  level?: CefrLevel;
  scenario?: string;
  /** Show English hints on screen (A1/A2 setting). */
  hints?: boolean;
}

export interface TutorTranslateRequest {
  text: string;
}

export interface TutorTranslateResponse {
  translation: string;
}
