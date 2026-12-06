import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Card } from '@/components';
import { color, fontSize, fontWeight, radius, spacing } from '@/theme/tokens';
import type { ExerciseComponentProps } from './types';
import { useWordAudio } from '../useWordAudio';


/**
 * `multiple_choice`: learner picks the correct translation of
 * `exercise.payload.prompt` from `exercise.payload.choices`. Correct answer
 * is `exercise.payload.answer`.
 */
export function MultipleChoice({ exercise, onComplete, onAnswer, busy, slot = 0 }: ExerciseComponentProps) {
  const { payload } = exercise;
  const audio = useWordAudio(payload, slot);
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const choices = useMemo(() => payload.choices ?? [], [payload.choices]);
  const isCorrect = checked && selected === payload.answer;

  function handleSelect(choice: string) {
    audio.play(choice);
    if (checked) return;
    setSelected(choice);
  }

  function handleCheck() {
    if (!selected) return;
    setChecked(true);
    onAnswer?.({ choice: selected });
    audio.playAnswerOnCheck(payload.answer);
  }

  function handleContinue() {
    onComplete({ correct: selected === payload.answer });
  }

  return (
    <View style={styles.container}>
      {audio.urlFor(payload.prompt) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Play ${payload.prompt}`}
          style={styles.row}
          onPress={() => audio.play(payload.prompt)}
        >
          <Text style={[styles.prompt, styles.grow]}>{payload.prompt}</Text>
          <Text>🔈</Text>
        </Pressable>
      ) : (
        <Text style={styles.prompt}>{payload.prompt}</Text>
      )}
      {payload.promptEn ? <Text style={styles.promptHint}>{payload.promptEn}</Text> : null}

      <View style={styles.choices}>
        {choices.map((choice) => {
          const isSelected = selected === choice;
          const showCorrect = checked && choice === payload.answer;
          const showWrong = checked && isSelected && choice !== payload.answer;

          return (
            <View key={choice} style={styles.row}>
            <Pressable
              testID={`choice-${choice}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected, disabled: checked && !audio.urlFor(choice) }}
              onPress={() => handleSelect(choice)}
              style={[
                styles.choice,
                isSelected && styles.choiceSelected,
                showCorrect && styles.choiceCorrect,
                showWrong && styles.choiceWrong,
                styles.grow,
              ]}
            >
              <Text
                style={[
                  styles.choiceLabel,
                  (isSelected || showCorrect) && styles.choiceLabelActive,
                ]}
              >
                {choice}
              </Text>
            </Pressable>
            </View>
          );
        })}
      </View>

      {checked && (
        <Card
          style={[styles.feedback, isCorrect ? styles.feedbackCorrect : styles.feedbackWrong]}
          padded
        >
          <Text style={styles.feedbackText}>
            {isCorrect ? 'Tačno! Correct.' : `Not quite. Correct answer: ${payload.answer}`}
          </Text>
        </Card>
      )}

      {!checked ? (
        <Button label="Check" onPress={handleCheck} disabled={!selected} testID="check-button" />
      ) : (
        <Button
          label="Continue"
          onPress={handleContinue}
          variant={isCorrect ? 'primary' : 'secondary'}
          loading={busy}
          testID="continue-button"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  container: {
    flex: 1,
    gap: spacing.md,
  },
  prompt: {
    fontSize: fontSize.xl,
    fontWeight: fontWeight.bold,
    color: color.blue900,
  },
  promptHint: {
    fontSize: fontSize.sm,
    color: color.gray500,
  },
  choices: {
    gap: spacing.sm,
  },
  choice: {
    borderWidth: 2,
    borderColor: color.gray200,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    backgroundColor: color.white,
  },
  choiceSelected: {
    borderColor: color.blue500,
    backgroundColor: color.blue50,
  },
  choiceCorrect: {
    borderColor: color.success,
    backgroundColor: color.successBg,
  },
  choiceWrong: {
    borderColor: color.error,
    backgroundColor: color.errorBg,
  },
  choiceLabel: {
    fontSize: fontSize.md,
    color: color.gray700,
    fontWeight: fontWeight.medium,
  },
  choiceLabelActive: {
    color: color.blue900,
  },
  feedback: {
    borderWidth: 0,
  },
  feedbackCorrect: {
    backgroundColor: color.successBg,
  },
  feedbackWrong: {
    backgroundColor: color.errorBg,
  },
  feedbackText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    color: color.gray800,
  },
});
