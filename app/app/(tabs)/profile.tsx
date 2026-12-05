import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TouchableWithoutFeedback, View } from 'react-native';
import { Button, Card, HeartsBar, ScreenContainer, XpBadge, StreakBadge } from '@/components';
import { useCourses } from '@/hooks/useCourses';
import { deriveLearnerLevel } from '@/features/tutor/level';
import { useHintsSetting } from '@/features/tutor/hintsSetting';
import { useProgress } from '@/hooks/useProgress';
import { useAuthStore } from '@/state/authStore';
import { useAutoplay, useAutoplayStore } from '@/state/autoplayStore';
import { useLessonVoice, useLessonVoiceStore, type LessonVoice } from '@/state/lessonVoiceStore';
import { color, fontSize, fontWeight, spacing } from '@/theme/tokens';
import { MAX_HEARTS } from '@/constants';

const VOICE_OPTIONS: { value: LessonVoice; label: string }[] = [
  { value: 'alternate', label: 'Alternate' },
  { value: 'female', label: 'Female voice' },
  { value: 'male', label: 'Male voice' },
];

export default function ProfileScreen() {
  const progressQuery = useProgress();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const lessonVoice = useLessonVoice();
  const setLessonVoice = useLessonVoiceStore((s) => s.setVoice);
  const { autoplay } = useAutoplay();
  const setAutoplay = useAutoplayStore((s) => s.setAutoplay);
  const coursesQuery = useCourses();
  const hintsSetting = useHintsSetting(deriveLearnerLevel(coursesQuery.data));

  const stats = progressQuery.data?.stats;

  return (
    <ScreenContainer backgroundColor={color.gray50}>
      <View style={styles.avatarWrap}>
        <Text style={styles.avatarEmoji}>🌼</Text>
        <Text style={styles.email}>{user?.email}</Text>
      </View>

      {progressQuery.isLoading ? (
        <ActivityIndicator color={color.blue700} style={styles.loader} />
      ) : (
        <View style={styles.statsGrid}>
          <Card style={styles.statCard} padded>
            <XpBadge xp={stats?.xp ?? 0} />
            <Text style={styles.statLabel}>Total XP</Text>
          </Card>
          <Card style={styles.statCard} padded>
            <StreakBadge streak={stats?.streak ?? 0} />
            <Text style={styles.statLabel}>Day streak</Text>
          </Card>
          <Card style={styles.statCardWide} padded>
            <HeartsBar hearts={stats?.hearts ?? MAX_HEARTS} maxHearts={MAX_HEARTS} />
            <Text style={styles.statLabel}>Hearts</Text>
          </Card>
        </View>
      )}

      <View style={styles.settings}>
        <Text style={styles.sectionTitle}>Settings</Text>
        <Card padded style={styles.settingsCard}>
          <Text style={styles.settingLabel}>Lesson voice</Text>
          <View style={styles.options} accessibilityRole="radiogroup">
            {VOICE_OPTIONS.map((o) => {
              const selected = lessonVoice === o.value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="radio"
                  accessibilityLabel={o.label}
                  accessibilityState={{ selected }}
                  onPress={() => setLessonVoice(o.value)}
                  style={[styles.option, selected && styles.optionSelected]}
                >
                  <Text style={styles.optionLabel}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.statLabel}>Alternate plays the female and the male voice in turn.</Text>
          {/* One element is the switch: TouchableWithoutFeedback puts its press handlers, role, label and
              state on the View it wraps, and the View keeps its own aria-checked for the web. */}
          <TouchableWithoutFeedback
            accessibilityRole="switch"
            accessibilityLabel="Play audio automatically"
            accessibilityState={{ checked: autoplay === 'on' }}
            onPress={() => void setAutoplay(autoplay === 'on' ? 'off' : 'on')}
          >
            <View aria-checked={autoplay === 'on'} style={styles.hintsRow}>
              <Text style={styles.hintsLabel}>Play audio automatically</Text>
              <View style={[styles.track, autoplay === 'on' && styles.trackOn]}>
                <View style={[styles.thumb, autoplay === 'on' && styles.thumbOn]} />
              </View>
            </View>
          </TouchableWithoutFeedback>
          <Text style={styles.statLabel}>
            Plays each phrase when an exercise opens and the answer after Check. Tapping a word always plays it.
          </Text>
        </Card>
        {coursesQuery.data !== undefined && hintsSetting.ready && hintsSetting.applies && (
          <Card style={styles.hintsCard} padded>
            <View style={styles.hintsRow}>
              <Text style={styles.hintsLabel}>English hints</Text>
              <Switch
                testID="english-hints-switch"
                value={hintsSetting.hints}
                onValueChange={(value) => void hintsSetting.setHints(value)}
              />
            </View>
            <Text testID="english-hints-caption" style={styles.statLabel}>
              Short English hints appear on screen in the voice tutor when you are stuck. Ljilja always speaks Bosnian.
            </Text>
          </Card>
        )}
      </View>

      <View style={styles.footer}>
        <Button label="Log out" onPress={() => logout()} variant="ghost" testID="logout-button" />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  avatarWrap: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg },
  avatarEmoji: { fontSize: 72 },
  email: { fontSize: fontSize.md, fontWeight: fontWeight.medium, color: color.blue900 },
  loader: { marginTop: spacing.xl },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  statCard: { flexBasis: '47%', alignItems: 'center', gap: spacing.xxs },
  statCardWide: { flexBasis: '100%', alignItems: 'center', gap: spacing.xxs },
  statLabel: { fontSize: fontSize.xs, color: color.gray500 },
  settings: { marginTop: spacing.lg, gap: spacing.xs },
  sectionTitle: { fontSize: fontSize.md, fontWeight: fontWeight.bold, color: color.blue900 },
  settingsCard: { gap: spacing.xs },
  settingLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: color.gray800 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  option: {
    borderWidth: 2,
    borderColor: color.gray200,
    borderRadius: 12,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    backgroundColor: color.white,
  },
  optionSelected: { borderColor: color.blue500, backgroundColor: color.blue50 },
  track: { width: 51, height: 31, borderRadius: 16, padding: 2, backgroundColor: color.gray200, justifyContent: 'center' },
  trackOn: { backgroundColor: color.blue500 },
  thumb: { width: 27, height: 27, borderRadius: 14, backgroundColor: color.white },
  thumbOn: { alignSelf: 'flex-end' },
  optionLabel: { fontSize: fontSize.sm, color: color.gray800 },
  hintsCard: { gap: spacing.xxs },
  hintsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hintsLabel: { fontSize: fontSize.md, fontWeight: fontWeight.medium, color: color.blue900 },
  footer: { marginTop: 'auto', paddingBottom: spacing.md },
});
