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
  // Per line id: the text at the tap, and whether its translation shows.
  const viewRef = useRef<Record<string, { text: string; shown: boolean }>>({});
  const [view, setView] = useState<Record<string, { text: string; shown: boolean }>>({});

  const setEntry = useCallback((text: string, entry: Translation) => {
    cacheRef.current = { ...cacheRef.current, [text]: entry };
    setCache(cacheRef.current);
  }, []);

  const onTranslate = useCallback(
    (id: string, text: string) => {
      const entry = cacheRef.current[text];
      const prev = viewRef.current[id];
      const same = prev?.text === text;
      const shown = entry?.status === 'done' && same ? !prev.shown : true;
      viewRef.current = { ...viewRef.current, [id]: { text, shown } };
      setView(viewRef.current);
      if (entry?.status === 'done' || entry?.status === 'pending') return;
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
          lines.map((seg, i) => {
            const v = view[seg.id];
            const tr = v?.shown ? cache[v.text] : undefined;
            return (
            <View key={seg.id}>
              <Text style={styles.line}>{seg.text}</Text>
              <Pressable
                testID="translate-button"
                accessibilityRole="button"
                accessibilityLabel="Translate"
                accessibilityState={{ expanded: tr !== undefined }}
                hitSlop={8}
                onPress={() => onTranslate(seg.id, seg.text)}
              >
                <Text style={styles.translateLink}>Translate</Text>
              </Pressable>
              {paired[i].map((text, j) => (
                <View key={j} testID="tutor-hint">
                  <Text style={styles.hint}>{text}</Text>
                </View>
              ))}
              {tr?.status === 'pending' && (
                <Text style={styles.hint} accessibilityLiveRegion="polite">
                  Translating…
                </Text>
              )}
              {tr?.status === 'error' && (
                <Text style={styles.hint} accessibilityLiveRegion="polite">
                  Couldn't translate
                </Text>
              )}
              {tr?.status === 'done' && (
                <View testID="tutor-translation">
                  <Text style={styles.translation}>{tr.text}</Text>
                </View>
              )}
            </View>
            );
          })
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
