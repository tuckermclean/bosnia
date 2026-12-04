import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { LessonRunnerScreen } from '../LessonRunnerScreen';
import { Speak } from '../exercises/Speak';
import type { Exercise } from '@/types/api';

// A18 pins A06-AC-9, A06-AC-10 and A06-AC-11 before the lesson voice change.
// No app code changes: these pass today.

const mockMutate = jest.fn();
let mockExercises: Exercise[] = [];
let mockHearts = 5;

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
}));

jest.mock('@/hooks/useLesson', () => ({
  useLesson: () => ({ isLoading: false, isError: false, data: { exercises: mockExercises } }),
}));

jest.mock('@/hooks/useProgress', () => ({
  useProgress: () => ({ isLoading: false, data: { stats: { xp: 0, streak: 0, hearts: mockHearts } } }),
  useCompleteLesson: () => ({ mutate: mockMutate }),
}));

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn(() => ({ seekTo: jest.fn(), play: jest.fn() })),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
}));

// Speak: RecordExercise is replaced by one button per score it can report.
jest.mock('@/features/pronunciation/RecordExercise', () => {
  const { Pressable, Text } = require('react-native');
  return {
    RecordExercise: ({ onComplete }: { onComplete?: (r: unknown) => void }) => (
      <>
        {[59, 60, 61].map((score) => (
          <Pressable
            key={score}
            testID={`score-${score}`}
            onPress={() => onComplete?.({ score, perWord: [], transcript: '' })}
          >
            <Text>score {score}</Text>
          </Pressable>
        ))}
      </>
    ),
  };
});

function mc(n: number): Exercise {
  return {
    id: `e${n}`,
    lessonId: 'l1',
    orderIndex: n,
    type: 'multiple_choice',
    reviewStatus: 'unreviewed',
    payload: { prompt: `Prompt ${n}`, answer: 'tacno', choices: ['tacno', 'netacno'] },
  };
}

async function answer(correct: boolean) {
  await fireEvent.press(screen.getByTestId(correct ? 'choice-tacno' : 'choice-netacno'));
  await fireEvent.press(screen.getByTestId('check-button'));
  await fireEvent.press(screen.getByTestId('continue-button'));
}

async function runWith(count: number, hearts: number, answers: boolean[]) {
  mockExercises = Array.from({ length: count }, (_, i) => mc(i + 1));
  mockHearts = hearts;
  await render(<LessonRunnerScreen lessonId="l1" />);
  for (const a of answers) await answer(a);
}

beforeEach(() => {
  mockMutate.mockClear();
});

describe('lesson runner (pinned A06)', () => {
  it('a wrong answer takes one heart and the run continues while hearts remain (A06-AC-9)', async () => {
    await runWith(4, 2, [false]);
    expect(screen.queryByText('Out of hearts')).toBeNull();
    expect(screen.getByText('Prompt 2')).toBeTruthy();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('a correct answer takes no heart (A06-AC-9)', async () => {
    await runWith(4, 1, [true, true]);
    expect(screen.queryByText('Out of hearts')).toBeNull();
    expect(screen.getByText('Prompt 3')).toBeTruthy();
  });

  it('reaching 0 hearts before the last exercise ends the run as out of hearts (A06-AC-9)', async () => {
    await runWith(4, 2, [false, false]);
    expect(screen.getByText('Out of hearts')).toBeTruthy();
    expect(screen.queryByText('Prompt 3')).toBeNull();
  });

  it('reports {lessonId, correctCount, total} once with the real tally at the end (A06-AC-10)', async () => {
    await runWith(5, 5, [true, true, true, false, false]);
    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate).toHaveBeenCalledWith({ lessonId: 'l1', correctCount: 3, total: 5 });
  });

  it('reports the real tally once for an out-of-hearts run (A06-AC-10)', async () => {
    await runWith(4, 2, [true, false, false]);
    expect(screen.getByText('Out of hearts')).toBeTruthy();
    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate).toHaveBeenCalledWith({ lessonId: 'l1', correctCount: 1, total: 4 });
  });

  it('the end screen shows a pass at 60% (3 of 5) (A06-AC-10)', async () => {
    await runWith(5, 5, [true, true, true, false, false]);
    expect(screen.getByText('Lesson complete!')).toBeTruthy();
    expect(screen.queryByText('Not quite there')).toBeNull();
  });

  it('the end screen shows no pass below 60% (2 of 5) (A06-AC-10)', async () => {
    await runWith(5, 5, [true, true, false, false, false]);
    expect(screen.getByText('Not quite there')).toBeTruthy();
    expect(screen.queryByText('Lesson complete!')).toBeNull();
  });
});

describe('Speak (pinned A06)', () => {
  const speak: Exercise = {
    id: 's1',
    lessonId: 'l1',
    orderIndex: 1,
    type: 'speak',
    reviewStatus: 'unreviewed',
    payload: { prompt: 'Say it', targetPhrase: 'Dobar dan' },
  };

  it.each([60, 61])('reports correct at a pronunciation score of %i (A06-AC-11)', async (score) => {
    const onComplete = jest.fn();
    await render(<Speak exercise={speak} onComplete={onComplete} />);
    await fireEvent.press(screen.getByTestId(`score-${score}`));
    await fireEvent.press(screen.getByTestId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('reports incorrect at a pronunciation score of 59 (A06-AC-11)', async () => {
    const onComplete = jest.fn();
    await render(<Speak exercise={speak} onComplete={onComplete} />);
    await fireEvent.press(screen.getByTestId('score-59'));
    await fireEvent.press(screen.getByTestId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
  });
});
