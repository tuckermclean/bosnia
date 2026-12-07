import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, HeartsBar, ProgressBar, ScreenContainer } from '@/components';
import { useCourses } from '@/hooks/useCourses';
import { useProgress } from '@/hooks/useProgress';
import { useCreateSession, useSession } from '@/hooks/useSession';
import { color, fontSize, fontWeight, spacing } from '@/theme/tokens';
import { MAX_HEARTS } from '@/constants';
import type { Course, Exercise, Session, SessionCompleteResponse } from '@/types/api';
import { ExerciseRenderer } from '@/features/lesson/exercises';
import { useSessionRunner } from './useSessionRunner';

export interface SessionRunnerScreenProps {
  sessionId: string;
}

function useExit() {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/home');
  };
}

export function SessionRunnerScreen({ sessionId }: SessionRunnerScreenProps) {
  const router = useRouter();
  const exit = useExit();
  const sessionQuery = useSession(sessionId);
  const progressQuery = useProgress();

  if (sessionQuery.isLoading || (sessionQuery.data && !sessionQuery.isFetchedAfterMount) || progressQuery.isLoading) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <ActivityIndicator color={color.blue700} size="large" />
        </View>
      </ScreenContainer>
    );
  }

  if (sessionQuery.isError || !sessionQuery.data) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.errorText}>Couldn't load this session.</Text>
          <Button label="Go back" onPress={exit} variant="ghost" />
        </View>
      </ScreenContainer>
    );
  }

  if (sessionQuery.data.completedAt) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.errorText}>This session is finished.</Text>
          <Button label="Back to Home" onPress={() => router.replace('/(tabs)/home')} />
        </View>
      </ScreenContainer>
    );
  }

  return (
    <SessionRunnerBody
      key={sessionId}
      session={sessionQuery.data}
      startingHearts={progressQuery.data?.stats.hearts ?? MAX_HEARTS}
    />
  );
}

/** A20's rule: the position among the session's exercises that have reference audio. */
function audioSlots(exercises: Exercise[]): Map<number, number> {
  const map = new Map<number, number>();
  let n = 0;
  exercises.forEach((e, i) => {
    if (
      (e.payload.audio && e.payload.audio.length > 0) ||
      e.payload.audioUrl ||
      (e.payload.wordAudio && e.payload.wordAudio.length > 0)
    ) {
      map.set(i, n++);
    }
  });
  return map;
}

function skillTitle(courses: Course[] | undefined, skillId: string): string | undefined {
  for (const course of courses ?? []) {
    for (const unit of course.units) {
      const skill = unit.skills.find((s) => s.id === skillId);
      if (skill) return skill.titleEn;
    }
  }
  return undefined;
}

function progressLines(reply: SessionCompleteResponse | null | undefined): string[] {
  const progress = reply?.progress;
  if (!reply || !progress) return [];
  const hadNoCrown = reply.crownLevel === 0 || (reply.crownLevel === 1 && reply.skillComplete);
  if (!hadNoCrown) return [];
  const lines = [`${progress.wordsLearned} of ${progress.wordsTotal} words learned`];
  const sessionsLeft = progress.sessionsRequired - progress.sessionsPassed;
  if (sessionsLeft > 0) lines.push(`${progress.sessionsPassed} of ${progress.sessionsRequired} sessions passed`);
  if (!reply.skillComplete) {
    const wordsLeft = progress.wordsTotal - progress.wordsLearned;
    if (sessionsLeft === 1) lines.push('One more session to finish this skill');
    else if (sessionsLeft >= 2) lines.push(`${sessionsLeft} more sessions to finish this skill`);
    if (wordsLeft === 1) lines.push('1 new word to go');
    else if (wordsLeft >= 2) lines.push(`${wordsLeft} new words to go`);
    if (sessionsLeft <= 0 && wordsLeft <= 0) lines.push('One more session to finish this skill');
  }
  return lines;
}

function SessionRunnerBody({ session, startingHearts }: { session: Session; startingHearts: number }) {
  const router = useRouter();
  const exit = useExit();
  const runner = useSessionRunner(session, startingHearts);
  const coursesQuery = useCourses();
  const createSession = useCreateSession();

  const exercises = React.useMemo<Exercise[]>(
    () =>
      session.exercises.map((e, i) => ({
        id: `${session.id}:${i}`,
        lessonId: session.id,
        orderIndex: i,
        type: e.type,
        payload: e.payload,
        reviewStatus: session.reviewStatus,
      })),
    [session],
  );
  const slots = React.useMemo(() => audioSlots(exercises), [exercises]);

  function handleRetry() {
    if (createSession.isPending) return;
    const isPractice = session.kind === 'practice' && !session.skillId;
    if (!session.skillId && !isPractice) return;
    createSession.mutate(session.skillId ? { skillId: session.skillId } : { kind: 'practice' }, {
      onSuccess: (created) => router.replace(`/session/${created.id}`),
    });
  }

  if (runner.phase === 'saveFailed') {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.errorText}>Couldn't save your progress.</Text>
          <Button label="Try again" onPress={runner.retrySave} />
        </View>
      </ScreenContainer>
    );
  }

  if (runner.phase === 'saving' && !runner.isOutOfHearts) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <ActivityIndicator color={color.blue700} size="large" />
        </View>
      </ScreenContainer>
    );
  }

  if (runner.phase === 'saving' || runner.phase === 'done') {
    const reply = runner.result;
    const passed = reply ? reply.passed : false;
    const correct = reply ? reply.correct : runner.correctCount;
    const outOf = reply ? reply.total : runner.total;
    const title = runner.isOutOfHearts ? 'Out of hearts' : passed ? 'Session complete!' : 'Not quite there';
    const emoji = runner.isOutOfHearts ? '💔' : passed ? '🌼' : '😕';
    const unlocked = (reply?.unlockedSkillIds ?? [])
      .map((id) => skillTitle(coursesQuery.data, id))
      .filter((t): t is string => !!t);
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.summaryEmoji}>{emoji}</Text>
          <Text style={styles.summaryTitle}>{title}</Text>
          <Text style={styles.summarySubtitle}>
            {correct} / {outOf} correct
          </Text>
          {progressLines(reply).map((line) => (
            <Text key={line} style={styles.summarySubtitle}>
              {line}
            </Text>
          ))}
          {reply && reply.crownLevel != null && reply.crownLevel >= 1 ? <Text style={styles.summarySubtitle}>{`Crown level ${reply.crownLevel}`}</Text> : null}
          {unlocked.map((t) => (
            <Text key={t} style={styles.summarySubtitle}>{`Unlocked: ${t}`}</Text>
          ))}
          {runner.phase === 'done' ? (
            <>
              {!passed && (session.skillId || session.kind === 'practice') ? (
                <Button label="Try Again" onPress={handleRetry} loading={createSession.isPending} testID="retry-button" />
              ) : null}
              <Button
                label="Back to Home"
                onPress={() => router.replace('/(tabs)/home')}
                variant={passed ? 'primary' : 'ghost'}
                testID="home-button"
              />
              {createSession.isError ? <Text style={styles.errorText}>Couldn't start a session.</Text> : null}
            </>
          ) : null}
        </View>
      </ScreenContainer>
    );
  }

  const current = exercises[runner.currentIndex];

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Exit session" onPress={exit} hitSlop={12}>
          <Text style={styles.closeIcon}>✕</Text>
        </Pressable>
        <ProgressBar progress={runner.progress} style={styles.progressBar} />
        <HeartsBar hearts={runner.hearts} />
      </View>
      {session.reviewStatus === 'unreviewed' ? <Text style={styles.unreviewedTag}>unreviewed content</Text> : null}

      <View style={styles.body}>
        {current ? (
          <ExerciseRenderer
            key={`${session.id}-${runner.currentIndex}`}
            exercise={current}
            onAnswer={runner.onAnswer}
            onComplete={runner.onComplete}
            busy={runner.busy}
            slot={slots.get(runner.currentIndex) ?? 0}
          />
        ) : (
          <Card padded>
            <Text>No exercises in this session.</Text>
          </Card>
        )}
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  errorText: { fontSize: fontSize.md, color: color.gray600 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingBottom: spacing.md },
  closeIcon: { fontSize: fontSize.lg, color: color.gray500 },
  progressBar: { flex: 1 },
  unreviewedTag: { fontSize: fontSize.sm, color: color.gray500, paddingBottom: spacing.sm },
  body: { flex: 1, paddingTop: spacing.sm },
  summaryEmoji: { fontSize: 64 },
  summaryTitle: { fontSize: fontSize.xl, fontWeight: fontWeight.bold, color: color.blue900 },
  summarySubtitle: { fontSize: fontSize.md, color: color.gray600, textAlign: 'center' },
});
