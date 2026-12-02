import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ListenChoose } from '../src/features/lesson/exercises/ListenChoose';
import { RecordExercise } from '../src/features/pronunciation/RecordExercise';
import type { Exercise } from '../src/types/api';

// B18-AC-7: the app hands an https reference URL to the audio player and plays
// it on a press, and skips a PLACEHOLDER:// URL. Pins A05 (RecordExercise) and
// A06 (ListenChoose) behaviour; no app code changes.

const mockSources: unknown[] = [];
const mockPlay = jest.fn();
const mockSeekTo = jest.fn();

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn((source: unknown) => {
    mockSources.push(source);
    return { seekTo: mockSeekTo, play: mockPlay };
  }),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
  useAudioRecorder: jest.fn(() => ({ uri: null, record: jest.fn(), stop: jest.fn(), prepareToRecordAsync: jest.fn() })),
  useAudioRecorderState: jest.fn(() => ({ durationMillis: 0 })),
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => undefined),
}));

jest.mock('../src/hooks/usePronunciation', () => ({
  useSubmitPronunciation: jest.fn(() => ({ mutate: jest.fn(), reset: jest.fn(), data: undefined })),
}));

const HTTPS_URL = 'https://example.test/audio/0123abcd.mp3';
const PLACEHOLDER_URL = 'PLACEHOLDER://0123abcd.mp3';

function exerciseWith(audioUrl: string): Exercise {
  return {
    id: 'b18-listen-1',
    lessonId: 'b18-lesson-1',
    orderIndex: 0,
    type: 'listen_choose',
    reviewStatus: 'unreviewed',
    payload: {
      prompt: 'Šta ste čuli?',
      answer: 'zdravo',
      choices: ['zdravo', 'hvala'],
      audioUrl,
    },
  };
}

const cases: Array<{ name: string; testID: string; renderIt: (url: string) => Promise<unknown> }> = [
  {
    name: 'ListenChoose',
    testID: 'play-audio',
    renderIt: (url) => render(<ListenChoose exercise={exerciseWith(url)} onComplete={jest.fn()} />),
  },
  {
    name: 'RecordExercise',
    testID: 'play-reference',
    renderIt: (url) => render(<RecordExercise targetPhrase="Dobar dan" audioUrl={url} exerciseId="b18-speak-1" />),
  },
];

describe.each(cases)('B18-AC-7: $name reference audio', ({ testID, renderIt }) => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    mockSources.length = 0;
    mockPlay.mockClear();
    mockSeekTo.mockClear();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('B18-AC-7: an https URL is given to the player, the button is enabled and a press plays it', async () => {
    await renderIt(HTTPS_URL);

    expect(mockSources.length).toBeGreaterThan(0);
    expect(mockSources.every((s) => s === HTTPS_URL)).toBe(true);
    const button = screen.getByTestId(testID);
    expect(button.props.accessibilityState?.disabled ?? false).toBe(false);
    expect(screen.queryByText('Audio not available yet')).toBeNull();

    await fireEvent.press(button);
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it('B18-AC-7: a PLACEHOLDER:// URL is skipped: null source, disabled button, notice, no play, no console.error', async () => {
    await renderIt(PLACEHOLDER_URL);

    expect(mockSources.length).toBeGreaterThan(0);
    expect(mockSources.every((s) => s === null)).toBe(true);
    const button = screen.getByTestId(testID);
    expect(button.props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByText('Audio not available yet')).toBeTruthy();

    await fireEvent.press(button);
    expect(mockPlay).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
