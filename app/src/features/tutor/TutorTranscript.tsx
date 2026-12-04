import React, { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { translateTutorLine } from '@/api/tutor';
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

type Translation = { status: 'pending' } | { status: 'done'; text: string } | { status: 'error' };

export default function TutorTranscript({ lines, hints }: { lines: TranscriptLine[]; hints: TutorHint[] }) {
  const paired = pairHints(lines, hints);
  // Per call: the transcript is mounted inside the call, so this goes with it.
  const cacheRef = useRef<Record<string, Translation>>({});
  const [cache, setCache] = useState<Record<string, Translation>>({});
  const [shown, setShown] = useState<Record<string, boolean>>({});

  const setEntry = useCallback((text: string, entry: Translation) => {
    cacheRef.current = { ...cacheRef.current, [text]: entry };
    setCache(cacheRef.current);
  }, []);

  const onTranslate = useCallback(
    (id: string, text: string) => {
      const entry = cacheRef.current[text];
      if (entry?.status === 'done') {
        setShown((s) => ({ ...s, [id]: !s[id] }));
        return;
      }
      setShown((s) => ({ ...s, [id]: true }));
      if (entry?.status === 'pending') return;
      setEntry(text, { status: 'pending' });
      translateTutorLine(text).then(
        (t) => setEntry(text, { status: 'done', text: t }),
        () => setEntry(text, { status: 'error' }),
      );
    },
    [setEntry],
  );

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
              <Pressable
                testID="translate-button"
                accessibilityRole="button"
                accessibilityLabel="Translate"
                onPress={() => onTranslate(seg.id, seg.text)}
              >
                <Text style={styles.translateLink}>Translate</Text>
              </Pressable>
              {paired[i].map((text, j) => (
                <View key={j} testID="tutor-hint">
                  <Text style={styles.hint}>{text}</Text>
                </View>
              ))}
              {shown[seg.id] && cache[seg.text]?.status === 'pending' && <Text style={styles.hint}>Translating…</Text>}
              {shown[seg.id] && cache[seg.text]?.status === 'error' && <Text style={styles.hint}>Couldn't translate</Text>}
              {shown[seg.id] && cache[seg.text]?.status === 'done' && (
                <View testID="tutor-translation">
                  <Text style={styles.translation}>{(cache[seg.text] as { text: string }).text}</Text>
                </View>
              )}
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
  translateLink: { color: color.gold300, fontSize: fontSize.xs, marginBottom: spacing.xxs },
  translation: { color: color.white, fontSize: fontSize.xs, marginBottom: spacing.xxs },
  hint: { color: color.gray300, fontSize: fontSize.xs, fontStyle: 'italic', marginBottom: spacing.xxs },
});
