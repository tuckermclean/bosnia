import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { color, radius } from '@/theme/tokens';
import type { WordAudio } from './useWordAudio';

/** A speaker for a Bosnian string; renders nothing when the string has no playable audio. Render it beside, not inside, a pressable. */
export function WordSpeaker({ audio, text }: { audio: WordAudio; text: string }) {
  if (!audio.urlFor(text)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Play ${text}`}
      onPress={() => audio.play(text)}
      hitSlop={8}
      style={styles.speaker}
    >
      <Text>🔈</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  speaker: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: color.blue50,
  },
});
