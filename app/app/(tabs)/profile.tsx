import React from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Card, HeartsBar, ScreenContainer, XpBadge, StreakBadge } from '@/components';
import { useCourses } from '@/hooks/useCourses';
import { deriveLearnerLevel } from '@/features/tutor/level';
import { useHintsSetting } from '@/features/tutor/hintsSetting';
import { useProgress } from '@/hooks/useProgress';
import { useAuthStore } from '@/state/authStore';
import { color, fontSize, fontWeight, spacing } from '@/theme/tokens';
import { MAX_HEARTS } from '@/constants';

export default function ProfileScreen() {
  const progressQuery = useProgress();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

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
  hintsCard: { marginTop: spacing.md, gap: spacing.xxs },
  hintsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hintsLabel: { fontSize: fontSize.md, fontWeight: fontWeight.medium, color: color.blue900 },
  footer: { marginTop: 'auto', paddingBottom: spacing.md },
});
