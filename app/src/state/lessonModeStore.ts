import { create } from 'zustand';
import type { LessonMode } from '@/types/api';

interface LessonModeState {
  lessonMode: LessonMode;
  setLessonMode: (value: unknown) => void;
}

/** Only `sessions` switches the mode on; a missing or unknown value is `fixed`. */
export function parseLessonMode(value: unknown): LessonMode {
  return value === 'sessions' ? 'sessions' : 'fixed';
}

export const useLessonModeStore = create<LessonModeState>((set) => ({
  lessonMode: 'fixed',
  setLessonMode: (value) => set({ lessonMode: parseLessonMode(value) }),
}));
