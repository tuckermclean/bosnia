import type { Exercise } from '@/types/api';

export interface ExerciseResult {
  correct: boolean;
}

/** The raw answer an exercise reports to the session API (B31's shape). */
export type RawAnswer =
  | { choice: string }
  | { tiles: string[] }
  | { attempts: { bs: string; en: string }[] }
  | Record<string, never>;

export interface ExerciseComponentProps {
  exercise: Exercise;
  /** Position among the lesson's exercises that have reference audio (0-based); drives Alternate. */
  slot?: number;
  /** Called once the learner has checked their answer and tapped "Continue". */
  onComplete: (result: ExerciseResult) => void;
  /** Called with the raw answer when the learner checks it (match pairs and speak: on Continue, before `onComplete`). */
  onAnswer?: (answer: RawAnswer) => void;
}
