import { useEffect } from 'react';
import { create } from 'zustand';
import { getDeviceSetting, setDeviceSetting } from '@/state/deviceSettings';

export type LessonVoice = 'alternate' | 'female' | 'male';

const SETTING_NAME = 'lessonVoice';

interface LessonVoiceState {
  voice: LessonVoice;
  /** True once the saved value has been read (or the read failed or was overtaken by a choice). */
  loaded: boolean;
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
  loaded: false,
  setVoice: async (voice) => {
    touched = true;
    set({ voice, loaded: true });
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
    set({ loaded: true });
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

/** True once the saved lesson voice has been read; loads it on first use. */
export function useLessonVoiceLoaded(): boolean {
  const loaded = useLessonVoiceStore((s) => s.loaded);
  const load = useLessonVoiceStore((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  return loaded;
}
