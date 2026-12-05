import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components';
import { spacing } from '@/theme/tokens';
import { RecordExercise } from '@/features/pronunciation/RecordExercise';
import { chooseAudioUrl } from '@/utils/voices';
import { useLessonVoice } from '@/state/lessonVoiceStore';
import type { PronunciationResult } from '@/types/api';
import type { ExerciseComponentProps } from './types';

/** Lessons pass a lower bar than a "great" score — enough to keep momentum. */
const PASS_THRESHOLD = 60;

/**
 * `speak`: the pronunciation exercise. Wraps `RecordExercise` and maps its
 * scored result into the generic lesson-runner `onComplete` contract.
 */
export function Speak({ exercise, onComplete, onAnswer, busy, slot = 0 }: ExerciseComponentProps) {
  const [result, setResult] = useState<PronunciationResult | null>(null);
  const { payload } = exercise;
  const voice = useLessonVoice();
  const chosenUrl = chooseAudioUrl(payload, voice, slot) ?? payload.audio?.[0]?.url ?? payload.audioUrl;

  if (!payload.targetPhrase) {
    return null;
  }

  return (
    <View style={styles.container}>
      <RecordExercise
        targetPhrase={payload.targetPhrase}
        audioUrl={chosenUrl}
        exerciseId={exercise.id}
        autoPlay
        onComplete={setResult}
      />

      {result && (
        <Button
          label="Continue"
          onPress={() => {
            onAnswer?.({});
            onComplete({ correct: result.score >= PASS_THRESHOLD });
          }}
          loading={busy}
          testID="continue-button"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: spacing.md },
});
