import type { Exercise } from '@/types/api';

export interface ExerciseResult {
  correct: boolean;
}

export interface ExerciseComponentProps {
  exercise: Exercise;
  /** Position among the lesson's exercises that have reference audio (0-based); drives Alternate. */
  slot?: number;
  /** Called once the learner has checked their answer and tapped "Continue". */
  onComplete: (result: ExerciseResult) => void;
}
