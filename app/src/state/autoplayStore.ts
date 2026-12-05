import { useEffect } from 'react';
import { create } from 'zustand';
import { getDeviceSetting, setDeviceSetting } from '@/state/deviceSettings';

export type AutoplayAudio = 'on' | 'off';

const SETTING_NAME = 'autoplayAudio';

interface AutoplayState {
  autoplay: AutoplayAudio;
  /** True once the saved value has been read (or the read failed or was overtaken by a choice). */
  loaded: boolean;
  setAutoplay: (value: AutoplayAudio) => Promise<void>;
  load: () => Promise<void>;
}

let loadStarted = false;
let touched = false;

function parse(value: string | null): AutoplayAudio {
  return value === 'off' ? 'off' : 'on';
}

export const useAutoplayStore = create<AutoplayState>((set) => ({
  autoplay: 'on',
  loaded: false,
  setAutoplay: async (value) => {
    touched = true;
    set({ autoplay: value, loaded: true });
    try {
      await setDeviceSetting(SETTING_NAME, value);
    } catch {
      // The choice still holds for this session.
    }
  },
  load: async () => {
    if (loadStarted) return;
    loadStarted = true;
    try {
      const saved = parse(await getDeviceSetting(SETTING_NAME));
      if (!touched) set({ autoplay: saved });
    } catch {
      // Keep the default.
    }
    set({ loaded: true });
  },
}));

/** The autoplay setting and whether it has been read; the first screen to use it loads the saved value. */
export function useAutoplay(): { autoplay: AutoplayAudio; loaded: boolean } {
  const autoplay = useAutoplayStore((s) => s.autoplay);
  const loaded = useAutoplayStore((s) => s.loaded);
  const load = useAutoplayStore((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  return { autoplay, loaded };
}
