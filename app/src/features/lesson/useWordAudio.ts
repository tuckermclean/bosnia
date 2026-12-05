import { useAutoplay } from '@/state/autoplayStore';
import { useLessonVoice } from '@/state/lessonVoiceStore';
import { startAutoplay } from '@/utils/autoplay';
import { chooseAudioUrl } from '@/utils/voices';
import type { ExercisePayload } from '@/types/api';

export interface WordAudio {
  /** The playable URL for a Bosnian string under the Lesson voice, or null. */
  urlFor: (text: string | undefined) => string | null;
  /** Play a string (a speaker press). */
  play: (text: string) => void;
  /** Play the answer from within the Check press, when autoplay is on and it has a playable entry. */
  playAnswerOnCheck: (text: string | undefined) => void;
}

function useRealPlayer(source: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
  const { useAudioPlayer } = require('expo-audio') as typeof import('expo-audio');
  return useAudioPlayer(source);
}

/** One audio player per exercise; it has a source only when some string has a playable entry. */
export function useWordAudio(payload: ExercisePayload, slot: number): WordAudio {
  const voice = useLessonVoice();
  const { autoplay } = useAutoplay();
  const items = payload.wordAudio ?? [];

  function urlFor(text: string | undefined): string | null {
    if (text === undefined) return null;
    const found = items.find((i) => i.text === text);
    return found ? chooseAudioUrl({ audio: found.audio }, voice, slot) : null;
  }

  // The initial source depends on the payload only (not the voice or slot), so a voice loading
  // after open does not make expo-audio release and recreate the player; every play replaces it.
  let initial: string | null = null;
  for (const i of items) {
    initial = chooseAudioUrl({ audio: i.audio }, 'female', 0);
    if (initial) break;
  }
  // The player (and the audio module) exist only for an exercise with a playable entry; the
  // payload of one mounted exercise does not change, so the hook order is stable.
  const player = initial !== null ? useRealPlayer(initial) : null;

  function start(url: string) {
    if (!player) return;
    try {
      player.replace(url);
    } catch {
      return;
    }
    startAutoplay(player, { fromStart: true, checkActivation: false });
  }

  return {
    urlFor,
    play(text) {
      const url = urlFor(text);
      if (url) start(url);
    },
    playAnswerOnCheck(text) {
      if (autoplay !== 'on') return;
      const url = urlFor(text);
      if (url) start(url);
    },
  };
}
