/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
import * as ReactNs from 'react';
import * as rntl from '@testing-library/react-native';
import type { Exercise } from '../src/types/api';

// A20: speakers on the Bosnian strings of MultipleChoice, WordBank and MatchPairs, the voice of a
// string, the slots of a lesson, the answer after Check, nothing on open, no console.error.
//
// Modules are required lazily, in a fresh module registry per test (load()), so a missing
// speaker fails each case on its own and a fresh store is another load() over the same device map.

jest.setTimeout(30000);

const AUTOPLAY_KEY = 'ljiljan.setting.autoplayAudio';
const VOICE_KEY = 'ljiljan.setting.lessonVoice';

const FEMALE_ID = 'bs-BA-VesnaNeural';
const MALE_ID = 'bs-BA-GoranNeural';

const url = (name: string) => `https://example.test/audio/${name}.mp3`;
const placeholder = (name: string) => `PLACEHOLDER://${name}.mp3`;

// The device store: one in-memory map of every key.
const mockStore = new Map<string, string>();
// The source at each play call; every source a player was given (hook argument or replace).
let mockPlaySources: unknown[] = [];
let mockAllSources: unknown[] = [];
const mockSeek = jest.fn();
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

jest.mock('expo-audio', () => {
  const R = require('react');
  return {
    useAudioPlayer: jest.fn((source: unknown) => {
      mockAllSources.push(source);
      const ref = R.useRef(null);
      if (ref.current === null) {
        const p: any = {
          lastArg: source,
          src: source,
          seekTo: (...a: unknown[]) => mockSeek(...a),
          replace: jest.fn((s: unknown) => {
            mockAllSources.push(s);
            p.src = s;
          }),
          play: (...a: unknown[]) => {
            mockPlaySources.push(p.src);
            return mockPlay(...a);
          },
        };
        ref.current = p;
      }
      const p = ref.current;
      // A changed hook argument is a new source, as in expo-audio.
      if (source !== p.lastArg) {
        p.lastArg = source;
        p.src = source;
      }
      return p;
    }),
    useAudioPlayerStatus: jest.fn(() => ({ playing: false, isLoaded: true })),
    useAudioRecorder: jest.fn(() => ({ uri: null, record: jest.fn(), stop: jest.fn(), prepareToRecordAsync: jest.fn() })),
    useAudioRecorderState: jest.fn(() => ({ durationMillis: 0 })),
    RecordingPresets: { HIGH_QUALITY: {} },
    requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
    setAudioModeAsync: jest.fn(async () => undefined),
  };
});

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
    MultipleChoice: require('../src/features/lesson/exercises/MultipleChoice').MultipleChoice,
    WordBank: require('../src/features/lesson/exercises/WordBank').WordBank,
    MatchPairs: require('../src/features/lesson/exercises/MatchPairs').MatchPairs,
    LessonRunnerScreen: require('../src/features/lesson/LessonRunnerScreen').LessonRunnerScreen,
  };
}

const bothVoices = (name: string) => [
  { voice: FEMALE_ID, url: url(`${name}-f`) },
  { voice: MALE_ID, url: url(`${name}-m`) },
];

const item = (text: string) => ({ text, audio: bothVoices(text.replace(/\s+/g, '-')) });
const f = (text: string) => url(`${text.replace(/\s+/g, '-')}-f`);
const m = (text: string) => url(`${text.replace(/\s+/g, '-')}-m`);

function ex(type: string, id: string, payload: Record<string, unknown>): Exercise {
  return { id, lessonId: 'wa-lesson', orderIndex: 0, type, reviewStatus: 'unreviewed', payload } as unknown as Exercise;
}

function mc(id: string, extra: Record<string, unknown> = {}, answer = 'zdravo'): Exercise {
  return ex('multiple_choice', id, {
    prompt: 'dobar dan',
    answer,
    choices: ['zdravo', 'hvala', 'molim'],
    wordAudio: [item('dobar dan'), item('zdravo'), item('hvala')],
    ...extra,
  });
}

function wb(id: string, extra: Record<string, unknown> = {}): Exercise {
  return ex('word_bank', id, {
    prompt: 'Good day',
    answer: 'dobar dan',
    choices: ['dobar', 'dan', 'molim'],
    wordAudio: [item('dobar'), item('dan'), item('dobar dan')],
    ...extra,
  });
}

function mp(id: string, extra: Record<string, unknown> = {}): Exercise {
  return ex('match_pairs', id, {
    prompt: 'Match the pairs',
    pairs: [
      { bs: 'zdravo', en: 'hello' },
      { bs: 'hvala', en: 'thanks' },
      { bs: 'molim', en: 'please' },
    ],
    wordAudio: [item('zdravo'), item('hvala')],
    ...extra,
  });
}

function listen(id: string): Exercise {
  return ex('listen_choose', id, { prompt: `Prompt ${id}`, answer: 'zdravo', choices: ['zdravo', 'hvala'], audio: bothVoices(id) });
}

function speak(id: string): Exercise {
  return ex('speak', id, { prompt: 'Say it', targetPhrase: 'Dobar dan', audio: bothVoices(id) });
}

const flush = (ms = 80) =>
  rntl.act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const isEnabled = (testID: string) => rntl.screen.getByTestId(testID).props.accessibilityState?.disabled !== true;
const speaker = (text: string) => rntl.screen.getByRole('button', { name: `Play ${text}` });
const maybeSpeaker = (text: string) => rntl.screen.queryByRole('button', { name: `Play ${text}` });
const allSpeakers = () => rntl.screen.queryAllByRole('button', { name: /^Play / });
const nonNullSources = () => mockAllSources.filter((s) => s !== null && s !== undefined);

let errorSpy: jest.SpyInstance;

beforeEach(() => {
  mockStore.clear();
  mockPlaySources = [];
  mockAllSources = [];
  mockSeek.mockClear();
  mockPlay.mockReset();
  mockExercises = [];
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  const calls = errorSpy.mock.calls.length;
  errorSpy.mockRestore();
  expect(calls).toBe(0);
});

// Render an exercise and let the settings stores load.
async function open(c: ReturnType<typeof load>, comp: any, exercise: Exercise, onComplete: any = jest.fn()) {
  const r = await c.render(c.h(comp, { exercise, onComplete }));
  await flush();
  return r;
}

describe('Multiple choice', () => {
  it('shows a speaker for the prompt only, none beside a choice; pressing a choice selects it and plays its URL (A20-AC-1, A25-AC-1)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mc('mc1'));

    expect(speaker('dobar dan')).toBeTruthy();
    expect(maybeSpeaker('zdravo') === null).toBe(true);
    expect(maybeSpeaker('hvala') === null).toBe(true);
    expect(maybeSpeaker('molim')).toBeNull();
    expect(allSpeakers().length).toBe(1);
    expect(mockPlay).not.toHaveBeenCalled();

    await c.fireEvent.press(rntl.screen.getByTestId('choice-hvala'));
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([f('hvala')]);
    expect(isEnabled('check-button')).toBe(true);
    for (const w of ['zdravo', 'molim']) {
      expect(rntl.screen.getByTestId(`choice-${w}`).props.accessibilityState?.selected).not.toBe(true);
    }
    expect(rntl.screen.getByTestId('choice-hvala').props.accessibilityState?.selected).toBe(true);
  });

  it('a press on a choice still plays after Check, whatever the choice, and changes nothing (A20-AC-1, A25-AC-4)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mc('mc2'));
    await c.fireEvent.press(rntl.screen.getByTestId('choice-hvala'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlaySources = [];

    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    expect(rntl.screen.getByTestId('choice-hvala').props.accessibilityState?.selected).toBe(true);
    expect(rntl.screen.getByTestId('choice-zdravo').props.accessibilityState?.selected).not.toBe(true);
  });
});

describe('Word bank', () => {
  it('no tile has a speaker in the bank or in the built sentence; pressing a tile plays its URL and moves it (A20-AC-1, A25-AC-2)', async () => {
    const c = load();
    await open(c, c.WordBank, wb('wb1'));

    const bank = () => rntl.within(rntl.screen.getByTestId('word-bank-bank'));
    const built = () => rntl.within(rntl.screen.getByTestId('word-bank-built'));
    expect(bank().queryByRole('button', { name: 'Play dobar' }) === null).toBe(true);
    expect(bank().queryByRole('button', { name: 'Play dan' }) === null).toBe(true);
    expect(bank().queryByRole('button', { name: 'Play molim' })).toBeNull();

    await c.fireEvent.press(rntl.screen.getByTestId('bank-dan-1'));
    expect(mockPlaySources).toEqual([f('dan')]);
    expect(rntl.screen.queryByTestId('bank-dan-1') === null).toBe(true);
    expect(built().queryByRole('button', { name: 'Play dan' })).toBeNull();

    // Add a tile: it moves to the built sentence, with no speaker.
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    expect(mockPlaySources).toEqual([f('dan'), f('dobar')]);
    expect(rntl.screen.queryByTestId('bank-dobar-0')).toBeNull();
    expect(built().queryByRole('button', { name: 'Play dobar' }) === null).toBe(true);
    expect(bank().queryByRole('button', { name: 'Play dobar' })).toBeNull();

    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByTestId('built-dobar-0'));
    expect(mockPlaySources).toEqual([f('dobar')]);
    // The tile is moved back to the bank.
    expect(rntl.screen.queryByTestId('built-dobar-0') === null).toBe(true);
    expect(rntl.screen.queryByTestId('bank-dobar-0') !== null).toBe(true);
  });

  it('after Check the feedback has a speaker for the answer that plays the answer URL, and changes nothing (A20-AC-1, A20-AC-4, A25-AC-4)', async () => {
    const c = load();
    await open(c, c.WordBank, wb('wb2'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dan-1'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();

    mockPlaySources = [];
    expect(rntl.screen.getByText('Continue')).toBeTruthy();
    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockPlaySources).toEqual([f('dobar dan')]);
    await c.fireEvent.press(rntl.screen.getByTestId('built-dan-1'));
    expect(mockPlaySources).toEqual([f('dobar dan'), f('dan')]);
    expect(rntl.screen.getByText('Continue')).toBeTruthy();
  });
});

describe('Match pairs', () => {
  it('no card has a speaker; pressing a Bosnian card plays it and selects it, and the exercise completes with correct true (A20-AC-1, A25-AC-3, A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MatchPairs, mp('mp1'), onComplete);

    expect(maybeSpeaker('zdravo') === null).toBe(true);
    expect(maybeSpeaker('hvala') === null).toBe(true);
    expect(maybeSpeaker('molim')).toBeNull();
    for (const en of ['hello', 'thanks', 'please']) expect(maybeSpeaker(en)).toBeNull();
    expect(allSpeakers().length).toBe(0);

    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-0'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);

    // A card selected, then the same card pressed again: it plays and stays selected.
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-1'));
    // A matched card pressed: it plays and changes nothing.
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-1'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-2'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-2'));
    await flush();

    await c.fireEvent.press(rntl.screen.getByTestId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });
});

describe('No recording', () => {
  const placeholderItem = (text: string) => ({
    text,
    audio: [
      { voice: FEMALE_ID, url: placeholder(`${text}-f`) },
      { voice: MALE_ID, url: placeholder(`${text}-m`) },
    ],
  });

  it.each([
    ['MultipleChoice', 'MultipleChoice', () => mc('nr1', { wordAudio: ['dobar dan', 'zdravo', 'hvala'].map(placeholderItem) })],
    ['WordBank', 'WordBank', () => wb('nr2', { wordAudio: ['dobar', 'dan', 'dobar dan'].map(placeholderItem) })],
    ['MatchPairs', 'MatchPairs', () => mp('nr3', { wordAudio: ['zdravo', 'hvala'].map(placeholderItem) })],
  ])('%s: placeholder entries only show no speaker, create no player source and play nothing (A20-AC-2)', async (_n, comp, make) => {
    const c = load();
    await open(c, (c as any)[comp], (make as () => Exercise)());
    expect(allSpeakers()).toEqual([]);
    expect(nonNullSources()).toEqual([]);
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it.each([
    ['MultipleChoice', () => mc('nr4', { wordAudio: undefined })],
    ['WordBank', () => wb('nr5', { wordAudio: undefined })],
    ['MatchPairs', () => mp('nr6', { wordAudio: undefined })],
  ])('%s: a payload without wordAudio shows no speaker, creates no player source and plays nothing (A20-AC-2)', async (name, make) => {
    const c = load();
    await open(c, (c as any)[name], (make as () => Exercise)());
    expect(allSpeakers()).toEqual([]);
    expect(nonNullSources()).toEqual([]);
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it('a string whose item is missing has no speaker, a press on another plays it, and Check on the missing one plays nothing (A20-AC-2, A25-AC-7)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mc('nr7', { wordAudio: [item('hvala')] }, 'zdravo'));
    expect(maybeSpeaker('hvala') === null).toBe(true);
    expect(maybeSpeaker('zdravo')).toBeNull();
    expect(maybeSpeaker('dobar dan')).toBeNull();
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
  });
});

describe('Nothing on open', () => {
  it.each([
    ['MultipleChoice', () => mc('no1')],
    ['WordBank', () => wb('no2')],
    ['MatchPairs', () => mp('no3')],
  ])('%s with wordAudio plays nothing on open or on a re-render (A20-AC-2)', async (name, make) => {
    const c = load();
    const exercise = (make as () => Exercise)();
    const r = await open(c, (c as any)[name], exercise);
    expect(nonNullSources().length).toBeGreaterThan(0);
    expect(allSpeakers().length).toBe(name === 'MultipleChoice' ? 1 : 0);
    await r.rerender(c.h((c as any)[name], { exercise, onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    expect(mockPlaySources).toEqual([]);
  });
});

describe('The voice', () => {
  it('with Female voice every speaker plays the female URL (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'female');
    const c = load();
    await open(c, c.MultipleChoice, mc('v1'));
    for (const w of ['dobar dan', 'zdravo', 'hvala']) {
      mockPlaySources = [];
      await c.fireEvent.press(w === 'dobar dan' ? speaker(w) : rntl.screen.getByTestId(`choice-${w}`));
      expect(mockPlaySources).toEqual([f(w)]);
    }
  });

  it('with Male voice every speaker plays the male URL (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'male');
    const c = load();
    await open(c, c.MultipleChoice, mc('v2'));
    for (const w of ['dobar dan', 'zdravo', 'hvala']) {
      mockPlaySources = [];
      await c.fireEvent.press(w === 'dobar dan' ? speaker(w) : rntl.screen.getByTestId(`choice-${w}`));
      expect(mockPlaySources).toEqual([m(w)]);
    }
  });

  it('Male voice applies to word bank tiles and match cards too (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'male');
    const c = load();
    const r = await open(c, c.WordBank, wb('v3'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    expect(mockPlaySources).toEqual([m('dobar')]);
    await r.unmount();
    mockPlaySources = [];
    await open(c, c.MatchPairs, mp('v4'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-1'));
    expect(mockPlaySources).toEqual([m('hvala')]);
  });

  it.each(['female', 'male'])('an item with only a playable male entry plays it under %s voice (A20-AC-3)', async (setting) => {
    mockStore.set(VOICE_KEY, setting);
    const only = {
      text: 'molim',
      audio: [
        { voice: FEMALE_ID, url: placeholder('molim-f') },
        { voice: MALE_ID, url: url('molim-only-m') },
      ],
    };
    const c = load();
    await open(c, c.MultipleChoice, mc('v5', { wordAudio: [item('zdravo'), only] }));
    expect(maybeSpeaker('molim') === null).toBe(true);
    await c.fireEvent.press(rntl.screen.getByTestId('choice-molim'));
    expect(mockPlaySources).toEqual([url('molim-only-m')]);
  });

  it('an item with only a playable female entry plays it under Male voice (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'male');
    const only = {
      text: 'molim',
      audio: [
        { voice: FEMALE_ID, url: url('molim-only-f') },
        { voice: MALE_ID, url: placeholder('molim-m') },
      ],
    };
    const c = load();
    await open(c, c.MultipleChoice, mc('v6', { wordAudio: [only] }));
    await c.fireEvent.press(rntl.screen.getByTestId('choice-molim'));
    expect(mockPlaySources).toEqual([url('molim-only-f')]);
  });
});

describe('Slots', () => {
  it('with Alternate, a multiple-choice with wordAudio, a listen_choose and a speak exercise take the female, male and female voice (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'alternate');
    const c = load();
    mockExercises = [mc('sl1'), listen('sl2'), speak('sl3')];
    await c.render(c.h(c.LessonRunnerScreen, { lessonId: 'wa-lesson' }));
    await flush();

    // First: its speakers play the female URL.
    expect(mockPlay).not.toHaveBeenCalled();
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('dobar dan')]);

    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Continue'));

    // Second: ListenChoose plays once on open, on the male URL.
    await c.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlaySources).toEqual([url('sl2-m')]);

    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Continue'));

    // Third: Speak plays once on open, on the female URL.
    await c.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlaySources).toEqual([url('sl3-f')]);
  });
});

describe('The answer after Check', () => {
  it.each([
    ['right', 'zdravo'],
    ['wrong', 'hvala'],
  ])('MultipleChoice with the setting on: Check after the %s choice plays the answer URL once, from the press (A20-AC-4)', async (_n, choice) => {
    const c = load();
    await open(c, c.MultipleChoice, mc('ck1'));
    await c.fireEvent.press(rntl.screen.getByTestId(`choice-${choice}`));
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([f('zdravo')]);

    // A press on the answer's choice replays it.
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('zdravo')]);
  });

  it.each([
    ['right', ['bank-dobar-0', 'bank-dan-1']],
    ['wrong', ['bank-dan-1']],
  ])('WordBank with the setting on: Check after a %s sentence plays the answer sentence URL once, from the press (A20-AC-4)', async (_n, tiles) => {
    const c = load();
    await open(c, c.WordBank, wb('ck2'));
    for (const t of tiles) await c.fireEvent.press(rntl.screen.getByTestId(t));
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    expect(mockPlaySources).toEqual([f('dobar dan')]);
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([f('dobar dan')]);
  });

  it('with an answer without an item, Check plays nothing in MultipleChoice and WordBank (A20-AC-4)', async () => {
    const c = load();
    const r = await open(c, c.MultipleChoice, mc('ck3', {}, 'molim'));
    await c.fireEvent.press(rntl.screen.getByTestId('choice-molim'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(allSpeakers().length).toBeGreaterThan(0);
    expect(mockPlay).not.toHaveBeenCalled();
    await r.unmount();

    await open(c, c.WordBank, wb('ck4', { wordAudio: [item('dobar'), item('dan')] }));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(allSpeakers().length).toBe(0);
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it('with the setting off, Check plays nothing in MultipleChoice and WordBank and the speakers still play (A20-AC-4)', async () => {
    mockStore.set(AUTOPLAY_KEY, 'off');
    const c = load();
    const r = await open(c, c.MultipleChoice, mc('ck5'));
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    mockPlay.mockClear();
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    await r.unmount();

    mockPlay.mockClear();
    mockPlaySources = [];
    await open(c, c.WordBank, wb('ck6'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dan-1'));
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockPlaySources).toEqual([f('dobar dan')]);
  });
});

describe('Slots across the three exercise types', () => {
  type C = ReturnType<typeof load>;

  const answerMc = async (c: C) => {
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    await c.fireEvent.press(rntl.screen.getByText('Continue'));
    await flush();
  };
  const answerWb = async (c: C) => {
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dobar-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('bank-dan-1'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    await c.fireEvent.press(rntl.screen.getByText('Continue'));
    await flush();
  };
  const answerListen = async (c: C) => {
    await c.fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    await c.fireEvent.press(rntl.screen.getByText('Continue'));
    await flush();
  };
  const answerMp = async (c: C) => {
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-0'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-1'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-1'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-bs-2'));
    await c.fireEvent.press(rntl.screen.getByTestId('match-en-2'));
    await flush();
    await c.fireEvent.press(rntl.screen.getByTestId('continue-button'));
    await flush();
  };
  const pressAndExpect = async (c: C, text: string, expected: string) => {
    mockPlaySources = [];
    await c.fireEvent.press(maybeSpeaker(text) ?? rntl.screen.getByText(text));
    expect(mockPlaySources).toEqual([expected]);
  };
  // A word bank tile moves when pressed: press it, then press it back, each plays.
  const pressTileAndExpect = async (c: C, text: string, expected: string) => {
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText(text));
    expect(mockPlaySources).toEqual([expected]);
    await c.fireEvent.press(rntl.screen.getByText(text));
    expect(mockPlaySources).toEqual([expected, expected]);
  };

  it('with Alternate, a multiple-choice in slot 1 plays male, a word bank in slot 2 female and a match pairs in slot 3 male (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'alternate');
    const c = load();
    mockExercises = [listen('sa1'), mc('sa2'), wb('sa3'), mp('sa4')];
    await c.render(c.h(c.LessonRunnerScreen, { lessonId: 'wa-lesson' }));
    await flush();
    await answerListen(c);

    await pressAndExpect(c, 'zdravo', m('zdravo'));
    await pressAndExpect(c, 'dobar dan', m('dobar dan'));
    await answerMc(c);

    await pressTileAndExpect(c, 'dobar', f('dobar'));
    await pressTileAndExpect(c, 'dan', f('dan'));
    await answerWb(c);

    await pressAndExpect(c, 'zdravo', m('zdravo'));
    await pressAndExpect(c, 'hvala', m('hvala'));
  });

  it('with Alternate, a multiple-choice in slot 0 plays female, a word bank in slot 1 male and a match pairs in slot 2 female (A20-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'alternate');
    const c = load();
    mockExercises = [mc('sb1'), wb('sb2'), mp('sb3')];
    await c.render(c.h(c.LessonRunnerScreen, { lessonId: 'wa-lesson' }));
    await flush();
    await pressAndExpect(c, 'zdravo', f('zdravo'));
    await answerMc(c);

    await pressTileAndExpect(c, 'dobar', m('dobar'));
    await pressTileAndExpect(c, 'dan', m('dan'));
    await answerWb(c);

    await pressAndExpect(c, 'zdravo', f('zdravo'));
    await pressAndExpect(c, 'hvala', f('hvala'));
  });
});
