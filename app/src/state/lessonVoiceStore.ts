import { useEffect } from 'react';
import { create } from 'zustand';
import { getDeviceSetting, setDeviceSetting } from '@/state/deviceSettings';

export type LessonVoice = 'alternate' | 'female' | 'male';

const SETTING_NAME = 'lessonVoice';

interface LessonVoiceState {
  voice: LessonVoice;
  setVoice: (voice: LessonVoice) => Promise<void>;
  load: () => Promise<void>;
}

let loadStarted = false;
let touched = false;

function parse(value: string | null): LessonVoice {
  return value === 'female' || value === 'male' ? value : 'alternate';
}

export const useLessonVoiceStore = create<LessonVoiceState>((set) => ({
  voice: 'alternate',
  setVoice: async (voice) => {
    touched = true;
    set({ voice });
    try {
      await setDeviceSetting(SETTING_NAME, voice);
    } catch {
      // The choice still holds for this session.
    }
  },
  load: async () => {
    if (loadStarted) return;
    loadStarted = true;
    try {
      const saved = parse(await getDeviceSetting(SETTING_NAME));
      if (!touched) set({ voice: saved });
    } catch {
      // Keep the default.
    }
  },
}));

/** The lesson voice; the first screen to use it loads the saved value. */
export function useLessonVoice(): LessonVoice {
  const voice = useLessonVoiceStore((s) => s.voice);
  const load = useLessonVoiceStore((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  return voice;
}
