/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
import * as ReactNs from 'react';
import * as rntl from '@testing-library/react-native';
import type { Exercise } from '../src/types/api';

// A18: the learner's lesson voice setting, the choice of audio per exercise,
// the Alternate slot, the first-use load and the sign-out.
//
// Modules are required lazily, in a fresh module registry per test (load()),
// so the not-yet-written setting store fails each case on its own and a
// "fresh store" is simply another load() over the same in-memory device store.

jest.setTimeout(30000);

const SETTING_KEY = 'ljiljan.setting.lessonVoice';
const ACCESS_KEY = 'ljiljan.accessToken';
const REFRESH_KEY = 'ljiljan.refreshToken';

const FEMALE_ID = 'bs-BA-VesnaNeural';
const MALE_ID = 'bs-BA-GoranNeural';
const UNKNOWN_ID = 'bs-BA-UnknownNeural';

const url = (name: string) => `https://example.test/audio/${name}.mp3`;
const placeholder = (name: string) => `PLACEHOLDER://${name}.mp3`;

// The device store: one in-memory map of every key.
const mockStore = new Map<string, string>();
const mockSources: unknown[] = [];
const mockPlay = jest.fn();
let mockExercises: Exercise[] = [];

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => (mockStore.has(key) ? (mockStore.get(key) as string) : null)),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn((source: unknown) => {
    mockSources.push(source);
    return { seekTo: jest.fn(), play: mockPlay };
  }),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
  useAudioRecorder: jest.fn(() => ({ uri: null, record: jest.fn(), stop: jest.fn(), prepareToRecordAsync: jest.fn() })),
  useAudioRecorderState: jest.fn(() => ({ durationMillis: 0 })),
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
}));

jest.mock('@/hooks/useCourses', () => ({
  useCourses: jest.fn(() => ({ isLoading: false, isError: false, data: [] })),
}));

jest.mock('@/hooks/useLesson', () => ({
  useLesson: () => ({ isLoading: false, isError: false, data: { exercises: mockExercises } }),
}));

jest.mock('@/hooks/useProgress', () => ({
  useProgress: () => ({ isLoading: false, data: { stats: { xp: 10, streak: 2, hearts: 5 } } }),
  useCompleteLesson: () => ({ mutate: jest.fn() }),
}));

jest.mock('@/hooks/usePronunciation', () => ({
  useSubmitPronunciation: jest.fn(() => ({ mutate: jest.fn(), reset: jest.fn(), data: undefined })),
}));

// The renderer's own React and react-native stay shared across registries, so
// only the app modules (and their stores) are fresh.
const sharedReact = ReactNs;
const sharedRN = jest.requireActual('react-native');

function load() {
  jest.resetModules();
  jest.doMock('react', () => sharedReact);
  jest.doMock('react-native', () => sharedRN);
  return {
    h: sharedReact.createElement as (...a: any[]) => any,
    render: rntl.render,
    fireEvent: rntl.fireEvent,
    waitFor: rntl.waitFor,
    ListenChoose: require('../src/features/lesson/exercises/ListenChoose').ListenChoose,
    Speak: require('../src/features/lesson/exercises/Speak').Speak,
    LessonRunnerScreen: require('../src/features/lesson/LessonRunnerScreen').LessonRunnerScreen,
    ProfileScreen: require('../app/(tabs)/profile').default,
    rq: require('@tanstack/react-query'),
    // Not yet written: required on demand so a missing module fails one case.
    lessonVoiceStore: () => require('../src/state/lessonVoiceStore').useLessonVoiceStore,
    authStore: () => require('../src/state/authStore').useAuthStore,
  };
}

type Setting = 'alternate' | 'female' | 'male';
const SETTINGS: Setting[] = ['alternate', 'female', 'male'];

function save(setting: Setting | string | null) {
  if (setting === null || setting === 'alternate') mockStore.delete(SETTING_KEY);
  else mockStore.set(SETTING_KEY, setting);
}

const bothVoices = (name: string) => [
  { voice: FEMALE_ID, url: url(`${name}-f`) },
  { voice: MALE_ID, url: url(`${name}-m`) },
];

function listen(id: string, extra: Record<string, unknown>): Exercise {
  return {
    id,
    lessonId: 'lv-lesson',
    orderIndex: 0,
    type: 'listen_choose',
    reviewStatus: 'unreviewed',
    payload: { prompt: `Prompt ${id}`, answer: 'zdravo', choices: ['zdravo', 'hvala'], ...extra },
  } as Exercise;
}

function speak(id: string, extra: Record<string, unknown>): Exercise {
  return {
    id,
    lessonId: 'lv-lesson',
    orderIndex: 0,
    type: 'speak',
    reviewStatus: 'unreviewed',
    payload: { prompt: 'Say it', targetPhrase: 'Dobar dan', ...extra },
  } as Exercise;
}

function lastSource() {
  return mockSources[mockSources.length - 1];
}

let errorSpy: jest.SpyInstance;

beforeEach(() => {
  mockStore.clear();
  mockSources.length = 0;
  mockPlay.mockClear();
  mockExercises = [];
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe('lesson voice', () => {
  it('Lesson, Alternate: two listen_choose and a speak exercise play female, male, female (A18-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, LessonRunnerScreen } = load();
    mockExercises = [
      listen('a1', { audio: bothVoices('a1') }),
      listen('a2', { audio: bothVoices('a2') }),
      speak('a3', { audio: bothVoices('a3') }),
    ];
    save('alternate');

    await render(h(LessonRunnerScreen, { lessonId: 'lv-lesson' }));
    await waitFor(() => expect(lastSource()).toBe(url('a1-f')));

    mockSources.length = 0;
    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    await fireEvent.press(rntl.screen.getByText('Continue'));
    await waitFor(() => expect(lastSource()).toBe(url('a2-m')));

    mockSources.length = 0;
    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    await fireEvent.press(rntl.screen.getByText('Continue'));
    await waitFor(() => expect(lastSource()).toBe(url('a3-f')));
    expect(rntl.screen.getByTestId('play-reference')).toBeTruthy();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('Lesson, Alternate: an exercise without reference audio takes no slot; audio exercises play female, male, female (A18-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, LessonRunnerScreen } = load();
    mockExercises = [
      listen('n1', { audio: bothVoices('n1') }),
      listen('n2', {}),
      listen('n3', { audio: bothVoices('n3') }),
      listen('n4', { audio: bothVoices('n4') }),
    ];
    save('alternate');

    await render(h(LessonRunnerScreen, { lessonId: 'lv-lesson' }));
    await waitFor(() => expect(lastSource()).toBe(url('n1-f')));

    const advance = async () => {
      await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
      await fireEvent.press(rntl.screen.getByText('Check'));
      await fireEvent.press(rntl.screen.getByText('Continue'));
    };

    await advance();
    // n2 has no reference audio: it takes no slot.
    await waitFor(() => expect(rntl.screen.getByText('Prompt n2')).toBeTruthy());
    mockSources.length = 0;
    await advance();
    await waitFor(() => expect(lastSource()).toBe(url('n3-m')));

    mockSources.length = 0;
    await advance();
    await waitFor(() => expect(lastSource()).toBe(url('n4-f')));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each(SETTINGS)(
    'Empty audio list: audio [] with an audioUrl is treated as absent and plays the audioUrl under %s (A18-AC-4)',
    async (setting) => {
      const { h, render, waitFor, ListenChoose, Speak } = load();
      save(setting);

      const a = await render(h(ListenChoose, { exercise: listen('ea1', { audio: [], audioUrl: url('ea') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('ea')));
      expect(mockSources.every((s) => s === url('ea'))).toBe(true);
      await a.unmount();

      mockSources.length = 0;
      await render(h(Speak, { exercise: speak('ea2', { audio: [], audioUrl: url('ea') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('ea')));
      expect(mockSources.every((s) => s === url('ea'))).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it.each(['female', 'male'] as const)(
    'Fixed voices: with %s every audio exercise plays that voice, in ListenChoose and Speak (A18-AC-3)',
    async (setting) => {
      const suffix = setting === 'female' ? 'f' : 'm';
      const { h, render, waitFor, ListenChoose, Speak } = load();
      save(setting);

      // A slot of 0 would give Alternate the female voice; a fixed setting must not follow it.
      const a = await render(h(ListenChoose, { exercise: listen('fx1', { audio: bothVoices('fx1') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url(`fx1-${suffix}`)));
      await a.unmount();

      mockSources.length = 0;
      await render(h(Speak, { exercise: speak('fx2', { audio: bothVoices('fx2') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url(`fx2-${suffix}`)));
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it.each(['female', 'male'] as const)(
    'Fixed voices at odd slots: with %s a lesson of audio exercises plays that voice at every slot, and ListenChoose and Speak at slot 1 too (A18-AC-3)',
    async (setting) => {
      const suffix = setting === 'female' ? 'f' : 'm';
      const { h, render, fireEvent, waitFor, LessonRunnerScreen, ListenChoose, Speak } = load();
      save(setting);
      mockExercises = [
        listen('os1', { audio: bothVoices('os1') }),
        listen('os2', { audio: bothVoices('os2') }),
        speak('os3', { audio: bothVoices('os3') }),
      ];

      const r = await render(h(LessonRunnerScreen, { lessonId: 'lv-lesson' }));
      await waitFor(() => expect(lastSource()).toBe(url(`os1-${suffix}`)));

      const advance = async () => {
        await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
        await fireEvent.press(rntl.screen.getByText('Check'));
        await fireEvent.press(rntl.screen.getByText('Continue'));
      };
      mockSources.length = 0;
      await advance();
      await waitFor(() => expect(lastSource()).toBe(url(`os2-${suffix}`)));
      mockSources.length = 0;
      await advance();
      await waitFor(() => expect(lastSource()).toBe(url(`os3-${suffix}`)));
      expect(rntl.screen.getByTestId('play-reference')).toBeTruthy();
      await r.unmount();

      mockSources.length = 0;
      const a = await render(h(ListenChoose, { exercise: listen('os4', { audio: bothVoices('os4') }), onComplete: jest.fn(), slot: 1 }));
      await waitFor(() => expect(lastSource()).toBe(url(`os4-${suffix}`)));
      expect(mockSources.every((s) => s === url(`os4-${suffix}`))).toBe(true);
      await a.unmount();

      mockSources.length = 0;
      await render(h(Speak, { exercise: speak('os5', { audio: bothVoices('os5') }), onComplete: jest.fn(), slot: 1 }));
      await waitFor(() => expect(lastSource()).toBe(url(`os5-${suffix}`)));
      expect(mockSources.every((s) => s === url(`os5-${suffix}`))).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it('Lesson, Alternate: a listen exercise then a speak exercise play female, then male (A18-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, LessonRunnerScreen } = load();
    mockExercises = [listen('ls1', { audio: bothVoices('ls1') }), speak('ls2', { audio: bothVoices('ls2') })];
    save('alternate');

    await render(h(LessonRunnerScreen, { lessonId: 'lv-lesson' }));
    await waitFor(() => expect(lastSource()).toBe(url('ls1-f')));

    mockSources.length = 0;
    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    await fireEvent.press(rntl.screen.getByText('Continue'));
    await waitFor(() => expect(lastSource()).toBe(url('ls2-m')));
    expect(rntl.screen.getByTestId('play-reference')).toBeTruthy();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each(SETTINGS)(
    'Fallback: Speak with both entries placeholders shows "Audio not available yet" and its player gets null under %s (A18-AC-4)',
    async (setting) => {
      const { h, render, waitFor, Speak } = load();
      save(setting);
      const audio = [
        { voice: FEMALE_ID, url: placeholder('sn-f') },
        { voice: MALE_ID, url: placeholder('sn-m') },
      ];

      await render(h(Speak, { exercise: speak('sn1', { audio }), onComplete: jest.fn() }));
      await waitFor(() => expect(mockSources.length).toBeGreaterThan(0));
      expect(mockSources.every((s) => s === null)).toBe(true);
      expect(rntl.screen.getByText('Audio not available yet')).toBeTruthy();
      expect(mockPlay).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it('Fallback: with Male voice and a placeholder male entry the player gets the female URL, play enabled (A18-AC-4)', async () => {
    const { h, render, waitFor, ListenChoose, Speak } = load();
    save('male');
    const audio = [
      { voice: FEMALE_ID, url: url('fb-f') },
      { voice: MALE_ID, url: placeholder('fb-m') },
    ];

    const a = await render(h(ListenChoose, { exercise: listen('fb1', { audio }), onComplete: jest.fn() }));
    await waitFor(() => expect(lastSource()).toBe(url('fb-f')));
    expect(rntl.screen.getByTestId('play-audio').props.accessibilityState?.disabled ?? false).toBe(false);
    expect(rntl.screen.queryByText('Audio not available yet')).toBeNull();
    await a.unmount();

    mockSources.length = 0;
    await render(h(Speak, { exercise: speak('fb2', { audio }), onComplete: jest.fn() }));
    await waitFor(() => expect(lastSource()).toBe(url('fb-f')));
    expect(rntl.screen.getByTestId('play-reference').props.accessibilityState?.disabled ?? false).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('Fallback: with both entries placeholders the player gets null and "Audio not available yet" shows (A18-AC-4)', async () => {
    const { h, render, fireEvent, waitFor, ListenChoose, Speak } = load();
    save('male');
    const audio = [
      { voice: FEMALE_ID, url: placeholder('fn-f') },
      { voice: MALE_ID, url: placeholder('fn-m') },
    ];

    const a = await render(h(ListenChoose, { exercise: listen('fn1', { audio }), onComplete: jest.fn() }));
    await waitFor(() => expect(mockSources.length).toBeGreaterThan(0));
    expect(mockSources.every((s) => s === null)).toBe(true);
    expect(rntl.screen.getByText('Audio not available yet')).toBeTruthy();
    expect(rntl.screen.getByTestId('play-audio').props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(rntl.screen.getByTestId('play-audio'));
    expect(mockPlay).not.toHaveBeenCalled();
    await a.unmount();

    mockSources.length = 0;
    await render(h(Speak, { exercise: speak('fn2', { audio }), onComplete: jest.fn() }));
    await waitFor(() => expect(mockSources.length).toBeGreaterThan(0));
    expect(mockSources.every((s) => s === null)).toBe(true);
    expect(mockPlay).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each(SETTINGS)(
    'Old payloads: a payload with only audioUrl plays that URL under %s (A18-AC-4)',
    async (setting) => {
      const { h, render, waitFor, ListenChoose, Speak } = load();
      save(setting);

      const a = await render(h(ListenChoose, { exercise: listen('op1', { audioUrl: url('old') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('old')));
      expect(mockSources.every((s) => s === url('old'))).toBe(true);
      await a.unmount();

      mockSources.length = 0;
      await render(h(Speak, { exercise: speak('op2', { audioUrl: url('old') }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('old')));
      expect(mockSources.every((s) => s === url('old'))).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it.each(SETTINGS)(
    'Unknown voice: an audio list whose only playable entry has an unknown voice id plays it under %s (A18-AC-4)',
    async (setting) => {
      const { h, render, waitFor, ListenChoose, Speak } = load();
      save(setting);
      const audio = [
        { voice: FEMALE_ID, url: placeholder('uv-f') },
        { voice: MALE_ID, url: placeholder('uv-m') },
        { voice: UNKNOWN_ID, url: url('uv-x') },
      ];

      const a = await render(h(ListenChoose, { exercise: listen('uv1', { audio }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('uv-x')));
      await a.unmount();

      mockSources.length = 0;
      await render(h(Speak, { exercise: speak('uv2', { audio }), onComplete: jest.fn() }));
      await waitFor(() => expect(lastSource()).toBe(url('uv-x')));
      expect(errorSpy).not.toHaveBeenCalled();
    }
  );

  it('Profile: Settings with three options, Alternate selected; Male voice saves only the lesson voice key; a fresh store reads it back; an unknown value loads as Alternate (A18-AC-1)', async () => {
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');
    const secure = require('expo-secure-store');
    const selected = (screen: any, name: string) =>
      screen.getByRole('radio', { name }).props.accessibilityState?.selected === true;

    const first = load();
    await first.render(first.h(first.rq.QueryClientProvider, { client: new first.rq.QueryClient({ defaultOptions: { queries: { retry: false } } }) }, first.h(first.ProfileScreen)));
    expect(rntl.screen.getByText('Settings')).toBeTruthy();
    expect(rntl.screen.getByText('Lesson voice')).toBeTruthy();
    await first.waitFor(() => expect(selected(rntl.screen, 'Alternate')).toBe(true));
    expect(selected(rntl.screen, 'Female voice')).toBe(false);
    expect(selected(rntl.screen, 'Male voice')).toBe(false);

    const before = new Map(mockStore);
    await first.fireEvent.press(rntl.screen.getByRole('radio', { name: 'Male voice' }));
    await first.waitFor(() => expect(mockStore.get(SETTING_KEY)).toBe('male'));
    await first.waitFor(() => expect(selected(rntl.screen, 'Male voice')).toBe(true));
    expect(selected(rntl.screen, 'Alternate')).toBe(false);
    expect(first.lessonVoiceStore().getState().voice).toBe('male');
    const changed = [...mockStore.keys()].filter((k) => mockStore.get(k) !== before.get(k));
    expect(changed).toEqual([SETTING_KEY]);
    expect([...before.keys()].every((k) => mockStore.has(k))).toBe(true);
    await rntl.screen.unmount();

    // A fresh store loaded from the saved value holds it again.
    secure.getItemAsync.mockClear();
    const second = load();
    await second.render(second.h(second.rq.QueryClientProvider, { client: new second.rq.QueryClient({ defaultOptions: { queries: { retry: false } } }) }, second.h(second.ProfileScreen)));
    await second.waitFor(() => expect(selected(rntl.screen, 'Male voice')).toBe(true));
    expect(second.lessonVoiceStore().getState().voice).toBe('male');
    await rntl.screen.unmount();

    // A saved value that is not one of the three loads as Alternate.
    mockStore.set(SETTING_KEY, 'soprano');
    secure.getItemAsync.mockClear();
    const third = load();
    await third.render(third.h(third.rq.QueryClientProvider, { client: new third.rq.QueryClient({ defaultOptions: { queries: { retry: false } } }) }, third.h(third.ProfileScreen)));
    await third.waitFor(() => expect(require('expo-secure-store').getItemAsync).toHaveBeenCalledWith(SETTING_KEY));
    await third.waitFor(() => expect(selected(rntl.screen, 'Alternate')).toBe(true));
    expect(third.lessonVoiceStore().getState().voice).toBe('alternate');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('Loaded on first use: with male saved and Profile never rendered, ListenChoose ends on the male URL (A18-AC-5)', async () => {
    const { h, render, waitFor, lessonVoiceStore, ListenChoose } = load();
    save('male');

    await render(h(ListenChoose, { exercise: listen('fu1', { audio: bothVoices('fu1') }), onComplete: jest.fn() }));
    await waitFor(() => expect(lastSource()).toBe(url('fu1-m')));
    await waitFor(() => expect(lessonVoiceStore().getState().voice).toBe('male'));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('Sign-out: logout clears the tokens and leaves male in the store and on the device (A18-AC-5)', async () => {
    const { h, render, waitFor, lessonVoiceStore, authStore, ListenChoose } = load();
    save('male');
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');

    await render(h(ListenChoose, { exercise: listen('so1', { audio: bothVoices('so1') }), onComplete: jest.fn() }));
    await waitFor(() => expect(lessonVoiceStore().getState().voice).toBe('male'));

    await authStore().getState().logout();

    expect(lessonVoiceStore().getState().voice).toBe('male');
    expect(mockStore.get(SETTING_KEY)).toBe('male');
    expect(mockStore.has(ACCESS_KEY)).toBe(false);
    expect(mockStore.has(REFRESH_KEY)).toBe(false);
  });
});
