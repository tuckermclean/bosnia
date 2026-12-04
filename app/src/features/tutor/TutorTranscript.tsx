import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Card } from '@/components/Card';
import { color, fontSize, spacing } from '@/theme/tokens';

export interface TranscriptLine {
  id: string;
  text: string;
}

export interface TutorHint {
  text: string;
  reply: string;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * One array of hint texts per line. A hint belongs to the newest line whose
 * text (spaces collapsed, trimmed) is the hint's reply or a non-empty start of
 * it; a hint with no line yet is in no array.
 */
export function pairHints(lines: TranscriptLine[], hints: TutorHint[]): string[][] {
  const out: string[][] = lines.map(() => []);
  const normLines = lines.map((l) => norm(l.text));
  for (const hint of hints) {
    const reply = norm(hint.reply);
    for (let i = normLines.length - 1; i >= 0; i--) {
      if (normLines[i] !== '' && reply.startsWith(normLines[i])) {
        out[i].push(hint.text);
        break;
      }
    }
  }
  return out;
}

export default function TutorTranscript({ lines, hints }: { lines: TranscriptLine[]; hints: TutorHint[] }) {
  const paired = pairHints(lines, hints);
  return (
    <Card style={styles.card} padded>
      <Text style={styles.title}>Transkript</Text>
      <ScrollView style={styles.scroll}>
        {lines.length === 0 ? (
          <Text style={styles.empty}>Say something in Bosnian to start…</Text>
        ) : (
          lines.map((seg, i) => (
            <View key={seg.id}>
              <Text style={styles.line}>{seg.text}</Text>
              {paired[i].map((text, j) => (
                <View key={j} testID="tutor-hint">
                  <Text style={styles.hint}>{text}</Text>
                </View>
              ))}
            </View>
          ))
        )}
      </ScrollView>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { maxHeight: 200, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 0 },
  title: { color: color.gold300, fontSize: fontSize.xs, marginBottom: spacing.xs },
  scroll: { maxHeight: 150 },
  empty: { color: color.gray300, fontSize: fontSize.sm, fontStyle: 'italic' },
  line: { color: color.white, fontSize: fontSize.sm, marginBottom: spacing.xxs },
  hint: { color: color.gray300, fontSize: fontSize.xs, fontStyle: 'italic', marginBottom: spacing.xxs },
});
