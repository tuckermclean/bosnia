import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { LessonRunnerScreen } from '../src/features/lesson/LessonRunnerScreen';
import type { Exercise } from '../src/types/api';

// B26: the lesson runner posts each answered exercise's result, and a failed
// post is quiet.

const mockComplete = jest.fn();
const mockRecordAnswer = jest.fn();
let mockExercises: Exercise[] = [];

jest.mock('@/api', () => ({
  progressApi: {
    getProgress: jest.fn(),
    completeLesson: jest.fn(),
    recordAnswer: (...args: unknown[]) => mockRecordAnswer(...args),
  },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
}));

jest.mock('@/hooks/useLesson', () => ({
  useLesson: () => ({ isLoading: false, isError: false, data: { exercises: mockExercises } }),
}));

jest.mock('@/hooks/useProgress', () => ({
  useProgress: () => ({ isLoading: false, data: { stats: { xp: 0, streak: 0, hearts: 5 } } }),
  useCompleteLesson: () => ({ mutate: mockComplete }),
}));

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn(() => ({ seekTo: jest.fn(), play: jest.fn() })),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
}));

function mc(id: string): Exercise {
  return {
    id,
    lessonId: 'l1',
    orderIndex: 0,
    type: 'multiple_choice',
    reviewStatus: 'unreviewed',
    payload: { prompt: `Prompt ${id}`, answer: 'tacno', choices: ['tacno', 'netacno'] },
  };
}

async function answer(correct: boolean) {
  await fireEvent.press(screen.getByTestId(correct ? 'choice-tacno' : 'choice-netacno'));
  await fireEvent.press(screen.getByTestId('check-button'));
  await fireEvent.press(screen.getByTestId('continue-button'));
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  mockComplete.mockClear();
  mockRecordAnswer.mockReset();
  mockExercises = [mc('first-id'), mc('second-id')];
});

describe('lesson runner answer posts', () => {
  it('posted per answer: each answered exercise is posted in order, then lesson-complete once (B26-AC-4)', async () => {
    mockRecordAnswer.mockResolvedValue({ recorded: true });
    await render(<LessonRunnerScreen lessonId="l1" />);

    await answer(true);
    expect(mockRecordAnswer).toHaveBeenCalledTimes(1);
    expect(mockRecordAnswer).toHaveBeenNthCalledWith(1, { exerciseId: 'first-id', correct: true });
    expect(mockComplete).not.toHaveBeenCalled();

    await answer(false);
    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1));

    expect(mockRecordAnswer).toHaveBeenCalledTimes(2);
    expect(mockRecordAnswer).toHaveBeenNthCalledWith(1, { exerciseId: 'first-id', correct: true });
    expect(mockRecordAnswer).toHaveBeenNthCalledWith(2, { exerciseId: 'second-id', correct: false });
    expect(mockComplete).toHaveBeenCalledWith({ lessonId: 'l1', correctCount: 1, total: 2 });
  });

  it('failure: a rejected post shows nothing, is not retried and does not stop the run or lesson-complete (B26-AC-5)', async () => {
    mockRecordAnswer.mockRejectedValue(new Error('network down'));
    await render(<LessonRunnerScreen lessonId="l1" />);

    await answer(true);
    await answer(true);
    await flush();
    await waitFor(() => expect(screen.getByText('Lesson complete!')).toBeTruthy());
    await flush();

    expect(mockRecordAnswer).toHaveBeenCalledTimes(2);
    expect(mockRecordAnswer).toHaveBeenNthCalledWith(1, { exerciseId: 'first-id', correct: true });
    expect(mockRecordAnswer).toHaveBeenNthCalledWith(2, { exerciseId: 'second-id', correct: true });
    expect(mockComplete).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/error|failed|network down|couldn't/i)).toBeNull();
    expect(screen.getByText('2 / 2 correct')).toBeTruthy();
  });
});
