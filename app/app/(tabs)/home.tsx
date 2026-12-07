import React, { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, HeartsBar, ScreenContainer, XpBadge, StreakBadge } from '@/components';
import { sessionsApi } from '@/api';
import { ApiError } from '@/api/client';
import { useLessonModeStore } from '@/state/lessonModeStore';
import { useCourses } from '@/hooks/useCourses';
import { useProgress } from '@/hooks/useProgress';
import { SkillPath } from '@/features/home/SkillPath';
import { color, fontSize, fontWeight, spacing } from '@/theme/tokens';
import { MAX_HEARTS } from '@/constants';
import type { SkillSummary } from '@/types/api';

export default function HomeScreen() {
  const router = useRouter();
  const coursesQuery = useCourses();
  const progressQuery = useProgress();
  const lessonMode = useLessonModeStore((s) => s.lessonMode);
  const starting = useRef(false);
  const [startFailed, setStartFailed] = useState(false);
  const [nothingToPractise, setNothingToPractise] = useState(false);
  const [pending, setPending] = useState(false);

  const isLoading = coursesQuery.isLoading || progressQuery.isLoading;
  const isError = coursesQuery.isError || progressQuery.isError;

  // MVP content is a single A1 course; index [0] per the backend contract.
  const course = coursesQuery.data?.[0];
  const stats = progressQuery.data?.stats;
  // Successful response, but no course (or a course with no units) — e.g. a
  // freshly booted/unseeded backend serving `{"courses":[]}`. Without this
  // branch nothing renders below the header, so the screen just looks blank.
  const isEmpty = !isLoading && !isError && (!course || course.units.length === 0);

  function handleSelectSkill(skill: SkillSummary) {
    if (!skill.unlocked) return;
    if (starting.current) return;
    if (useLessonModeStore.getState().lessonMode === 'sessions') {
      starting.current = true;
      setPending(true);
      setStartFailed(false);
      setNothingToPractise(false);
      sessionsApi
        .create({ skillId: skill.id })
        .then((created) => router.push(`/session/${created.id}`))
        .catch(() => setStartFailed(true))
        .finally(() => {
          starting.current = false;
          setPending(false);
        });
      return;
    }
    const firstLesson = skill.lessons[0];
    if (firstLesson) {
      router.push(`/lesson/${firstLesson.id}`);
    }
  }

  const hasCrown = !!course?.units.some((u) => u.skills.some((s) => s.crownLevel >= 1));

  function handlePractice() {
    if (starting.current) return;
    starting.current = true;
    setPending(true);
    setStartFailed(false);
    setNothingToPractise(false);
    sessionsApi
      .create({ kind: 'practice' })
      .then((created) => router.push(`/session/${created.id}`))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 409) setNothingToPractise(true);
        else setStartFailed(true);
      })
      .finally(() => {
        starting.current = false;
        setPending(false);
      });
  }

  return (
    <ScreenContainer padded={false} backgroundColor={color.gray50}>
      <View style={styles.header}>
        <View>
          <Text style={styles.greeting}>Dobrodošli 👋</Text>
          <Text style={styles.greetingSub}>Welcome back</Text>
        </View>
        <View style={styles.headerBadges}>
          {stats ? <StreakBadge streak={stats.streak} /> : null}
          {stats ? <XpBadge xp={stats.xp} /> : null}
        </View>
      </View>
      {stats ? (
        <View style={styles.heartsRow}>
          <HeartsBar hearts={stats.hearts} maxHearts={MAX_HEARTS} />
        </View>
      ) : null}

      {startFailed && (
        <View style={styles.heartsRow}>
          <Text style={styles.errorText}>Couldn't start a session.</Text>
        </View>
      )}

      {nothingToPractise && (
        <View style={styles.heartsRow}>
          <Text style={styles.errorText}>Nothing to practise yet.</Text>
        </View>
      )}

      {hasCrown && (
        <View style={styles.practiceRow}>
          <Button label="Practice" onPress={handlePractice} disabled={pending} />
          <Text style={styles.practiceCaption}>Review words from the skills you have finished</Text>
        </View>
      )}

      {isLoading && (
        <View style={styles.center}>
          <ActivityIndicator color={color.blue700} size="large" />
        </View>
      )}

      {isError && !isLoading && (
        <View style={styles.center}>
          <Text style={styles.errorText}>Couldn't load your course. Pull to refresh soon.</Text>
        </View>
      )}

      {isEmpty && (
        <View style={styles.center}>
          <Text style={styles.errorText}>No lessons loaded yet</Text>
          <Text style={styles.emptyHint}>Make sure the backend is running and seeded.</Text>
        </View>
      )}

      {course && course.units.length > 0 && (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          {course.units.map((unit) => (
            <SkillPath
              key={unit.id}
              unit={unit}
              onSelectSkill={handleSelectSkill}
              sessionProgress={lessonMode === 'sessions' ? progressQuery.data?.sessionProgress : undefined}
            />
          ))}
        </ScrollView>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  greeting: { fontSize: fontSize.lg, fontWeight: fontWeight.bold, color: color.blue900 },
  greetingSub: { fontSize: fontSize.sm, color: color.gray500 },
  headerBadges: { flexDirection: 'row', gap: spacing.xs },
  heartsRow: { paddingHorizontal: spacing.md, paddingTop: spacing.xs },
  practiceRow: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.xs },
  practiceCaption: { color: color.gray500, textAlign: 'center', fontSize: fontSize.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  errorText: { color: color.gray500, textAlign: 'center' },
  emptyHint: { color: color.gray500, textAlign: 'center', marginTop: spacing.xs, fontSize: fontSize.sm },
  scrollContent: { padding: spacing.md, paddingBottom: spacing.xxl },
});
