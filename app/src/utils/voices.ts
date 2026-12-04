import { isPlayableAudioUrl } from '@/utils/audio';
import type { ExercisePayload } from '@/types/api';

export type VoiceGender = 'female' | 'male';
export type LessonVoiceSetting = 'alternate' | VoiceGender;

const VOICE_GENDERS: Record<string, VoiceGender> = {
  'bs-BA-VesnaNeural': 'female',
  'bs-BA-GoranNeural': 'male',
};

/** Gender of a known voice id; unknown ids have none. */
export function voiceGender(voiceId: string): VoiceGender | undefined {
  return Object.prototype.hasOwnProperty.call(VOICE_GENDERS, voiceId) ? VOICE_GENDERS[voiceId] : undefined;
}

/**
 * Picks the reference audio URL for an exercise: the first playable entry of
 * the wanted gender, else the first playable entry, else null. Alternate wants
 * female on an even slot and male on an odd one.
 */
export function chooseAudioUrl(
  payload: Pick<ExercisePayload, 'audio' | 'audioUrl'>,
  setting: LessonVoiceSetting,
  slot: number
): string | null {
  const candidates: { voice?: string; url: string }[] = payload.audio && payload.audio.length > 0
    ? payload.audio.filter((e) => isPlayableAudioUrl(e.url))
    : isPlayableAudioUrl(payload.audioUrl)
      ? [{ url: payload.audioUrl }]
      : [];
  if (candidates.length === 0) return null;
  const wanted: VoiceGender = setting === 'alternate' ? (slot % 2 === 0 ? 'female' : 'male') : setting;
  const match = candidates.find((c) => c.voice !== undefined && voiceGender(c.voice) === wanted);
  return (match ?? candidates[0]).url;
}
