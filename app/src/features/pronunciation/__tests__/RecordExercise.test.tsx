import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RecordExercise } from '../RecordExercise';
import type { PronunciationResult } from '@/types/api';

// Pins A05-AC-2..5 (RecordExercise) before A19 adds an autoPlay prop.

const mockRecorder = {
  uri: 'file:///tmp/rec.m4a' as string | null,
  prepareToRecordAsync: jest.fn(async () => undefined),
  record: jest.fn(),
  stop: jest.fn(async () => undefined),
};
const mockRequestPermission = jest.fn(async () => ({ granted: true }));
const mockMutate = jest.fn();
const mockReset = jest.fn();
const mockState: { data: PronunciationResult | undefined } = { data: undefined };

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn(() => ({ seekTo: jest.fn(), play: jest.fn() })),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
  useAudioRecorder: jest.fn(() => mockRecorder),
  useAudioRecorderState: jest.fn(() => ({ durationMillis: 0 })),
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: (...a: unknown[]) => (mockRequestPermission as any)(...a),
  setAudioModeAsync: jest.fn(async () => undefined),
}));

jest.mock('@/hooks/usePronunciation', () => ({
  useSubmitPronunciation: jest.fn(() => ({
    mutate: (...a: unknown[]) => (mockMutate as any)(...a),
    reset: (...a: unknown[]) => (mockReset as any)(...a),
    data: mockState.data,
  })),
}));

const RESULT: PronunciationResult = {
  score: 66.6,
  transcript: 'dobar dan',
  perWord: [
    { target: 'Dobar', matched: true },
    { target: 'dan', matched: false },
  ],
} as unknown as PronunciationResult;

async function startAndStop() {
  fireEvent.press(await screen.findByTestId('start-recording'));
  fireEvent.press(await screen.findByTestId('stop-recording'));
}

describe('RecordExercise (pinned A05)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRecorder.uri = 'file:///tmp/rec.m4a';
    mockState.data = undefined;
    mockRequestPermission.mockImplementation(async () => ({ granted: true }));
    mockMutate.mockImplementation(() => undefined);
  });

  it('stopping a recording submits it with the target phrase and exercise id, without another tap (A05-AC-2)', async () => {
    await render(<RecordExercise targetPhrase="Dobar dan" exerciseId="ex-1" />);
    await startAndStop();
    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
    expect(mockMutate.mock.calls[0][0]).toEqual({
      audioUri: 'file:///tmp/rec.m4a',
      targetPhrase: 'Dobar dan',
      exerciseId: 'ex-1',
    });
    expect(mockRecorder.stop).toHaveBeenCalled();
  });

  it('a graded result shows the rounded score, a chip per target word and the transcript, and goes to onComplete (A05-AC-3)', async () => {
    const onComplete = jest.fn();
    mockMutate.mockImplementation((_v: unknown, opts: { onSuccess: (r: PronunciationResult) => void }) => {
      mockState.data = RESULT;
      void Promise.resolve().then(() => opts.onSuccess(RESULT));
    });
    await render(<RecordExercise targetPhrase="Dobar dan" exerciseId="ex-1" onComplete={onComplete} />);
    await startAndStop();
    expect(await screen.findByText('67')).toBeTruthy();
    expect(screen.getByText('Dobar')).toBeTruthy();
    expect(screen.getByText('dan')).toBeTruthy();
    expect(screen.getByText('dobar dan')).toBeTruthy();
    expect(onComplete).toHaveBeenCalledWith(RESULT);
  });

  it('a refused microphone permission shows the permission message and records nothing (A05-AC-4)', async () => {
    mockRequestPermission.mockImplementation(async () => ({ granted: false }));
    await render(<RecordExercise targetPhrase="Dobar dan" exerciseId="ex-1" />);
    fireEvent.press(await screen.findByTestId('start-recording'));
    expect(
      await screen.findByText('Microphone permission is required to practice pronunciation.'),
    ).toBeTruthy();
    expect(mockRecorder.prepareToRecordAsync).not.toHaveBeenCalled();
    expect(mockRecorder.record).not.toHaveBeenCalled();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('a failed submission shows the error message and offers Try again (A05-AC-5)', async () => {
    mockMutate.mockImplementation((_v: unknown, opts: { onError: (e: Error) => void }) => {
      void Promise.resolve().then(() => opts.onError(new Error("boom")));
    });
    await render(<RecordExercise targetPhrase="Dobar dan" exerciseId="ex-1" />);
    await startAndStop();
    expect(await screen.findByText('Something went wrong grading your pronunciation.')).toBeTruthy();
    const retry = screen.getByText('Try again');
    expect(retry).toBeTruthy();
    await act(async () => {
      fireEvent.press(retry);
    });
    expect(mockReset).toHaveBeenCalled();
    expect(await screen.findByTestId('start-recording')).toBeTruthy();
  });
});
