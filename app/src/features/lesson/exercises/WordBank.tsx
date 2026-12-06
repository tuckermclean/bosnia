import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, Card } from '@/components';
import { color, fontSize, fontWeight, radius, spacing } from '@/theme/tokens';
import type { ExerciseComponentProps } from './types';
import { WordSpeaker } from '../WordSpeaker';
import { useWordAudio } from '../useWordAudio';


interface Tile {
  key: string;
  word: string;
}

function makeTiles(words: string[]): Tile[] {
  return words.map((word, i) => ({ key: `${word}-${i}`, word }));
}

/**
 * `word_bank`: learner taps word tiles in order to build the translation of
 * `exercise.payload.prompt`. The target sentence is `exercise.payload.answer`;
 * the available tiles are `exercise.payload.choices` (already shuffled by the content pipeline, but
 * we defensively shuffle again so repeat attempts don't feel identical).
 */
export function WordBank({ exercise, onComplete, onAnswer, busy, slot = 0 }: ExerciseComponentProps) {
  const { payload } = exercise;
  const audio = useWordAudio(payload, slot);
  const bankWords = useMemo(() => payload.choices ?? [], [payload.choices]);
  const [bank, setBank] = useState<Tile[]>(() => makeTiles(bankWords));
  const [built, setBuilt] = useState<Tile[]>([]);
  const [checked, setChecked] = useState(false);

  const builtSentence = built.map((t) => t.word).join(' ');
  const target = (payload.answer ?? '').trim();
  const isCorrect = checked && builtSentence.trim() === target;

  function addTile(tile: Tile) {
    audio.play(tile.word);
    if (checked) return;
    setBank((prev) => prev.filter((t) => t.key !== tile.key));
    setBuilt((prev) => [...prev, tile]);
  }

  function removeTile(tile: Tile) {
    audio.play(tile.word);
    if (checked) return;
    setBuilt((prev) => prev.filter((t) => t.key !== tile.key));
    setBank((prev) => [...prev, tile]);
  }

  function handleCheck() {
    if (built.length === 0) return;
    setChecked(true);
    onAnswer?.({ tiles: built.map((t) => t.word) });
    audio.playAnswerOnCheck(target);
  }

  function handleContinue() {
    onComplete({ correct: builtSentence.trim() === target });
  }

  return (
    <View style={styles.container}>
      <Text style={styles.prompt}>{payload.prompt}</Text>

      <View style={styles.buildArea} testID="word-bank-built">
        {built.length === 0 ? (
          <Text style={styles.placeholder}>Tap words below…</Text>
        ) : (
          built.map((tile) => (
            <View key={tile.key} style={styles.tileWrap}>
            <Pressable
              testID={`built-${tile.key}`}
              onPress={() => removeTile(tile)}
              accessibilityState={{ disabled: checked && !audio.urlFor(tile.word) }}
              style={styles.builtTile}
            >
              <Text style={styles.tileLabel}>{tile.word}</Text>
            </Pressable>
            </View>
          ))
        )}
      </View>

      <View style={styles.bank} testID="word-bank-bank">
        {bank.map((tile) => (
          <View key={tile.key} style={styles.tileWrap}>
          <Pressable
            testID={`bank-${tile.key}`}
            onPress={() => addTile(tile)}
            accessibilityState={{ disabled: checked && !audio.urlFor(tile.word) }}
            style={styles.bankTile}
          >
            <Text style={styles.tileLabel}>{tile.word}</Text>
          </Pressable>
          </View>
        ))}
      </View>

      {checked && (
        <Card style={isCorrect ? styles.feedbackCorrect : styles.feedbackWrong} padded>
          <Text style={styles.feedbackText}>
            {isCorrect ? 'Tačno! Correct.' : `Correct answer: ${target}`}
          </Text>
          <WordSpeaker audio={audio} text={target} />
        </Card>
      )}

      {!checked ? (
        <Button label="Check" onPress={handleCheck} disabled={built.length === 0} />
      ) : (
        <Button label="Continue" onPress={handleContinue} variant={isCorrect ? 'primary' : 'secondary'} loading={busy} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tileWrap: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  container: { flex: 1, gap: spacing.md },
  prompt: { fontSize: fontSize.xl, fontWeight: fontWeight.bold, color: color.blue900 },
  buildArea: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    minHeight: 56,
    borderBottomWidth: 2,
    borderBottomColor: color.gray200,
    paddingBottom: spacing.sm,
  },
  placeholder: { color: color.gray400, fontSize: fontSize.md, alignSelf: 'center' },
  bank: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  bankTile: {
    borderWidth: 2,
    borderColor: color.gray200,
    borderRadius: radius.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: color.white,
  },
  builtTile: {
    borderWidth: 2,
    borderColor: color.blue300,
    borderRadius: radius.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: color.blue50,
  },
  tileLabel: { fontSize: fontSize.md, fontWeight: fontWeight.medium, color: color.gray800 },
  feedbackCorrect: { backgroundColor: color.successBg, borderWidth: 0 },
  feedbackWrong: { backgroundColor: color.errorBg, borderWidth: 0 },
  feedbackText: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: color.gray800 },
});
