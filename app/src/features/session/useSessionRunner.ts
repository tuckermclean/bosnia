import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionsApi } from '@/api';
import { useCompleteSession } from '@/hooks/useSession';
import type { Session, SessionAnswer, SessionCompleteResponse } from '@/types/api';
import type { ExerciseResult } from '@/features/lesson/exercises/types';

/** How long Continue waits for an answer's post before counting the component's own result. */
export const ANSWER_WAIT_MS = 10_000;

export type SessionPhase = 'running' | 'saving' | 'saveFailed' | 'done';

interface PostEntry {
  answer: SessionAnswer;
  status: 'pending' | 'ok' | 'failed';
  correct?: boolean;
  reposted: boolean;
  settled: Promise<void>;
}

export interface UseSessionRunnerResult {
  phase: SessionPhase;
  currentIndex: number;
  total: number;
  progress: number;
  hearts: number;
  correctCount: number;
  busy: boolean;
  isOutOfHearts: boolean;
  result: SessionCompleteResponse | null;
  onAnswer: (answer: SessionAnswer) => void;
  onComplete: (result: ExerciseResult) => void;
  retrySave: () => void;
}

/**
 * Drives one session: resumes at the first unanswered exercise, posts each raw
 * answer and counts the server's verdict (the component's when the post fails
 * or takes over 10 s), and at the end re-posts the failed answers once each
 * and posts `complete` once (not with no answer).
 */
export function useSessionRunner(session: Session, startingHearts: number): UseSessionRunnerResult {
  const sessionId = session.id;
  const total = session.exercises.length;
  const completeSession = useCompleteSession(sessionId);
  const completeRef = useRef(completeSession.mutateAsync);
  completeRef.current = completeSession.mutateAsync;

  const init = useRef<{ index: number; hearts: number; correct: number; recorded: number } | null>(null);
  if (!init.current) {
    const recorded = new Set(session.answers.map((a) => a.index));
    let first = session.exercises.findIndex((e) => !recorded.has(e.index));
    if (first < 0) first = total;
    const wrong = session.answers.filter((a) => !a.correct).length;
    init.current = {
      index: first,
      hearts: Math.max(0, startingHearts - wrong),
      correct: session.answers.filter((a) => a.correct).length,
      recorded: session.answers.length,
    };
  }

  const [currentIndex, setCurrentIndex] = useState(init.current.index);
  const [hearts, setHearts] = useState(init.current.hearts);
  const [correctCount, setCorrectCount] = useState(init.current.correct);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SessionCompleteResponse | null>(null);
  const [phase, setPhase] = useState<SessionPhase>(
    init.current.index >= total || init.current.hearts <= 0 ? 'saving' : 'running',
  );

  const recordedRef = useRef(new Set(session.answers.map((a) => a.index)));
  const heartsRef = useRef(init.current.hearts);
  const answeredRef = useRef(init.current.recorded);
  const busyRef = useRef(false);
  const endedRef = useRef(false);
  const posts = useRef(new Map<number, PostEntry>());

  const complete = useCallback(async () => {
    setPhase('saving');
    try {
      setResult(await completeRef.current());
      setPhase('done');
    } catch {
      setPhase('saveFailed');
    }
  }, []);

  const finish = useCallback(async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    setPhase('saving');
    if (answeredRef.current === 0) {
      setPhase('done');
      return;
    }
    const failed = [...posts.current.entries()].filter(([, e]) => e.status === 'failed' && !e.reposted);
    await Promise.allSettled(
      failed.map(([index, entry]) => {
        entry.reposted = true;
        return sessionsApi.answer(sessionId, { index, answer: entry.answer });
      }),
    );
    await complete();
  }, [complete, sessionId]);

  useEffect(() => {
    if (init.current && (init.current.index >= total || init.current.hearts <= 0)) void finish();
    // Once, on open: later ends come from onComplete.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onAnswer = useCallback(
    (answer: SessionAnswer) => {
      const index = currentIndex;
      const entry: PostEntry = { answer, status: 'pending', reposted: false, settled: Promise.resolve() };
      entry.settled = sessionsApi.answer(sessionId, { index, answer }).then(
        (reply) => {
          // A reply that comes after the 10 s wait changes nothing.
          if (entry.status !== 'pending') return;
          entry.status = 'ok';
          entry.correct = reply.correct;
        },
        () => {
          entry.status = 'failed';
        },
      );
      posts.current.set(index, entry);
    },
    [currentIndex, sessionId],
  );

  const onComplete = useCallback(
    async (own: ExerciseResult) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      const index = currentIndex;
      const entry = posts.current.get(index);
      if (entry) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          entry.settled,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, ANSWER_WAIT_MS);
          }),
        ]);
        if (timer) clearTimeout(timer);
        // A post still pending now counts as failed (it is not cancelled).
        if (entry.status === 'pending') entry.status = 'failed';
      }
      const correct = entry && entry.status === 'ok' ? Boolean(entry.correct) : own.correct;
      answeredRef.current += 1;
      if (correct) {
        setCorrectCount((n) => n + 1);
      } else {
        heartsRef.current = Math.max(0, heartsRef.current - 1);
        setHearts(heartsRef.current);
      }
      busyRef.current = false;
      setBusy(false);
      let next = index + 1;
      while (next < total && recordedRef.current.has(next)) next++;
      setCurrentIndex(next);
      if (heartsRef.current <= 0 || next >= total) void finish();
    },
    [currentIndex, total, finish],
  );

  const retrySave = useCallback(() => {
    void complete();
  }, [complete]);

  return {
    phase,
    currentIndex,
    total,
    progress: total > 0 ? Math.min(currentIndex, total) / total : 0,
    hearts,
    correctCount,
    busy,
    isOutOfHearts: hearts <= 0,
    result,
    onAnswer,
    onComplete,
    retrySave,
  };
}
