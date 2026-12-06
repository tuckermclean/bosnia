/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
import * as ReactNs from 'react';
import { StyleSheet } from 'react-native';
import * as rntl from '@testing-library/react-native';
import type { Exercise } from '../src/types/api';

// A25: a press on a Bosnian choice, tile or card plays it; no speaker beside an item; the prompt of
// a multiple choice keeps its speaker and plays on a press; a press after Check, on a matched card
// or during the wrong flash only plays; one player, each play from the start; the voice; no recording.
//
// Modules are required lazily, in a fresh module registry per test (load()), as A20's test does.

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
// Every seekTo and play of the exercise's players, in order; players created (one per mount).
let mockEvents: string[] = [];
let mockPlayers = 0;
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
        mockPlayers += 1;
        const p: any = {
          lastArg: source,
          src: source,
          seekTo: (...a: unknown[]) => {
            mockEvents.push(`seek:${String(a[0])}`);
            return mockSeek(...a);
          },
          replace: jest.fn((s: unknown) => {
            mockAllSources.push(s);
            p.src = s;
          }),
          play: (...a: unknown[]) => {
            mockPlaySources.push(p.src);
            mockEvents.push(`play:${String(p.src)}`);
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
  mockEvents = [];
  mockPlayers = 0;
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

// ---- A25 helpers ----

const press = (el: any) => rntl.fireEvent.press(el);
const byId = (testID: string) => rntl.screen.getByTestId(testID);
const isSelected = (testID: string) => byId(testID).props.accessibilityState?.selected === true;
const flat = (testID: string) => (StyleSheet.flatten(byId(testID).props.style) ?? {}) as Record<string, unknown>;
const isMatchedCard = (testID: string) => flat(testID).opacity === 0.7;
const bank = () => rntl.within(byId('word-bank-bank'));
const built = () => rntl.within(byId('word-bank-built'));
const seekPlay = (...urls: string[]) => urls.flatMap((u) => ['seek:0', `play:${u}`]);

// An en->bs multiple choice: choices zdravo and hvala have items, molim has none; the prompt has none.
function mcBs(id: string, extra: Record<string, unknown> = {}) {
  return ex('multiple_choice', id, {
    prompt: 'Hello',
    answer: 'zdravo',
    choices: ['zdravo', 'hvala', 'molim'],
    wordAudio: [item('zdravo'), item('hvala')],
    ...extra,
  });
}

// A bs->en multiple choice: the prompt has an item, the choices are English.
function mcPrompt(id: string, extra: Record<string, unknown> = {}) {
  return ex('multiple_choice', id, {
    prompt: 'dobar dan',
    answer: 'good day',
    choices: ['good day', 'thanks', 'please'],
    wordAudio: [item('dobar dan')],
    ...extra,
  });
}

// A word bank whose tiles dobar and dan have items and whose tile molim has none.
function wbT(id: string, extra: Record<string, unknown> = {}) {
  return wb(id, { wordAudio: [item('dobar'), item('dan'), item('dobar dan')], ...extra });
}

// Match pairs: zdravo (bs-0) and hvala (bs-1) have items, molim (bs-2) has none.
const mpT = (id: string, extra: Record<string, unknown> = {}) => mp(id, extra);

const matchAll = async (c: ReturnType<typeof load>) => {
  for (const i of [0, 1, 2]) {
    await c.fireEvent.press(byId(`match-bs-${i}`));
    await c.fireEvent.press(byId(`match-en-${i}`));
  }
  await flush();
};

describe('Multiple choice, Bosnian choices', () => {
  it('no choice has a Play button; a choice with an item is selected and plays its URL, one without is selected and plays nothing (A25-AC-1, A25-AC-7)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcBs('t1'));

    expect(allSpeakers().length).toBe(0);
    for (const w of ['zdravo', 'hvala', 'molim']) expect(maybeSpeaker(w) === null).toBe(true);
    expect(isEnabled('check-button')).toBe(false);
    expect(mockPlay).not.toHaveBeenCalled();

    await c.fireEvent.press(byId('choice-hvala'));
    expect(mockPlaySources).toEqual([f('hvala')]);
    expect(isSelected('choice-hvala')).toBe(true);
    expect(isEnabled('check-button')).toBe(true);

    mockPlaySources = [];
    await c.fireEvent.press(byId('choice-molim'));
    expect(mockPlaySources).toEqual([]);
    expect(isSelected('choice-molim')).toBe(true);
    expect(isSelected('choice-hvala')).toBe(false);
    expect(isEnabled('check-button')).toBe(true);
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });
});

describe('Multiple choice, Bosnian prompt', () => {
  it('exactly one Play button, for the prompt; pressing the prompt text and then the button each play its URL and select no choice; an English choice selects and plays nothing (A25-AC-1)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcPrompt('t2'));

    expect(rntl.screen.getAllByRole('button', { name: 'Play dobar dan' }).length).toBe(1);
    expect(allSpeakers().length).toBe(1);
    expect(mockPlay).not.toHaveBeenCalled();

    await c.fireEvent.press(rntl.screen.getByText('dobar dan'));
    expect(mockPlaySources).toEqual([f('dobar dan')]);
    for (const w of ['good day', 'thanks', 'please']) expect(isSelected(`choice-${w}`)).toBe(false);
    expect(isEnabled('check-button')).toBe(false);

    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockPlaySources).toEqual([f('dobar dan'), f('dobar dan')]);
    for (const w of ['good day', 'thanks', 'please']) expect(isSelected(`choice-${w}`)).toBe(false);
    expect(isEnabled('check-button')).toBe(false);

    await c.fireEvent.press(byId('choice-thanks'));
    expect(mockPlaySources).toEqual([f('dobar dan'), f('dobar dan')]);
    expect(isSelected('choice-thanks')).toBe(true);
    expect(isEnabled('check-button')).toBe(true);
  });

  it('a prompt without an item has no Play button and its text plays nothing (A25-AC-1, A25-AC-7)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcPrompt('t2b', { wordAudio: [item('thanks')] }));
    expect(maybeSpeaker('dobar dan') === null).toBe(true);
    await c.fireEvent.press(rntl.screen.getByText('dobar dan'));
    expect(mockPlay).not.toHaveBeenCalled();
    expect(isEnabled('check-button')).toBe(false);
  });
});

describe('Word bank', () => {
  it('a press moves a tile from the bank and back and plays it; a tile without an item moves and plays nothing; no tile has a Play button; the feedback keeps the answer speaker (A25-AC-2, A25-AC-7)', async () => {
    const c = load();
    await open(c, c.WordBank, wbT('t3'));

    expect(allSpeakers().length).toBe(0);
    for (const w of ['dobar', 'dan', 'molim']) {
      expect(bank().queryByRole('button', { name: `Play ${w}` }) === null).toBe(true);
    }

    await c.fireEvent.press(byId('bank-dobar-0'));
    expect(mockPlaySources).toEqual([f('dobar')]);
    expect(rntl.screen.queryByTestId('bank-dobar-0') === null).toBe(true);
    expect(rntl.screen.queryByTestId('built-dobar-0') !== null).toBe(true);
    expect(built().queryByRole('button', { name: 'Play dobar' }) === null).toBe(true);

    await c.fireEvent.press(byId('built-dobar-0'));
    expect(mockPlaySources).toEqual([f('dobar'), f('dobar')]);
    expect(rntl.screen.queryByTestId('built-dobar-0') === null).toBe(true);
    expect(rntl.screen.queryByTestId('bank-dobar-0') !== null).toBe(true);

    mockPlaySources = [];
    await c.fireEvent.press(byId('bank-molim-2'));
    expect(mockPlaySources).toEqual([]);
    expect(rntl.screen.queryByTestId('bank-molim-2') === null).toBe(true);
    expect(rntl.screen.queryByTestId('built-molim-2') !== null).toBe(true);
    await c.fireEvent.press(byId('built-molim-2'));
    expect(mockPlaySources).toEqual([]);
    expect(rntl.screen.queryByTestId('bank-molim-2') !== null).toBe(true);

    await c.fireEvent.press(byId('bank-dobar-0'));
    await c.fireEvent.press(byId('bank-dan-1'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(rntl.screen.getByText('Continue') !== null).toBe(true);
    expect(rntl.screen.getAllByRole('button', { name: 'Play dobar dan' }).length).toBe(1);
    expect(allSpeakers().length).toBe(1);
    mockPlaySources = [];
    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockPlaySources).toEqual([f('dobar dan')]);
  });
});

describe('Match pairs', () => {
  it('a Bosnian card with an item is selected and plays; an English card is selected and plays nothing; no card has a Play button; the exercise completes with correct true (A25-AC-3, A25-AC-7)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MatchPairs, mpT('t4'), onComplete);

    expect(allSpeakers().length).toBe(0);
    const idle = flat('match-bs-0').backgroundColor;
    expect(flat('match-en-0').backgroundColor).toBe(idle);

    await c.fireEvent.press(byId('match-bs-0'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    expect(flat('match-bs-0').backgroundColor).not.toBe(idle);

    await c.fireEvent.press(byId('match-en-0'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    expect(isMatchedCard('match-bs-0')).toBe(true);
    expect(isMatchedCard('match-en-0')).toBe(true);

    // An English card alone is selected and plays nothing.
    await c.fireEvent.press(byId('match-en-1'));
    expect(flat('match-en-1').backgroundColor).not.toBe(idle);
    expect(mockPlaySources).toEqual([f('zdravo')]);
    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    expect(isMatchedCard('match-bs-1')).toBe(true);

    // A Bosnian card without an item is selected and plays nothing.
    await c.fireEvent.press(byId('match-bs-2'));
    expect(flat('match-bs-2').backgroundColor).not.toBe(idle);
    await c.fireEvent.press(byId('match-en-2'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    await flush();

    await c.fireEvent.press(byId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });
});

describe('After Check and matched', () => {
  it('MultipleChoice: after Check a press on a choice plays it and changes no selection or result (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MultipleChoice, mcBs('t5'), onComplete);
    await c.fireEvent.press(byId('choice-hvala'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlaySources = [];

    await c.fireEvent.press(byId('choice-zdravo'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    await c.fireEvent.press(byId('choice-hvala'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    expect(isSelected('choice-hvala')).toBe(true);
    expect(isSelected('choice-zdravo')).toBe(false);
    expect(rntl.screen.getByText('Continue') !== null).toBe(true);
    await c.fireEvent.press(byId('continue-button'));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
  });

  it('MultipleChoice: presses after a right Check keep the result true (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MultipleChoice, mcBs('t5b'), onComplete);
    await c.fireEvent.press(byId('choice-zdravo'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    await c.fireEvent.press(byId('choice-hvala'));
    await c.fireEvent.press(byId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('WordBank: after Check a press on a built tile or a bank tile plays it and moves nothing; the result is unchanged (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.WordBank, wbT('t6'), onComplete);
    await c.fireEvent.press(byId('bank-dobar-0'));
    await c.fireEvent.press(byId('bank-dan-1'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlaySources = [];

    await c.fireEvent.press(byId('built-dobar-0'));
    expect(mockPlaySources).toEqual([f('dobar')]);
    expect(rntl.screen.queryByTestId('built-dobar-0') !== null).toBe(true);
    expect(rntl.screen.queryByTestId('bank-dobar-0') === null).toBe(true);
    await c.fireEvent.press(byId('built-dan-1'));
    expect(mockPlaySources).toEqual([f('dobar'), f('dan')]);
    expect(rntl.screen.queryByTestId('built-dan-1') !== null).toBe(true);
    await c.fireEvent.press(rntl.screen.getByText('Continue'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('WordBank: a bank tile pressed after a wrong Check plays and stays in the bank; the result stays false (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.WordBank, wbT('t6b'), onComplete);
    await c.fireEvent.press(byId('bank-dan-1'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    mockPlaySources = [];

    await c.fireEvent.press(byId('bank-dobar-0'));
    expect(mockPlaySources).toEqual([f('dobar')]);
    expect(rntl.screen.queryByTestId('bank-dobar-0') !== null).toBe(true);
    expect(rntl.screen.queryByTestId('built-dobar-0') === null).toBe(true);
    expect(rntl.screen.queryByTestId('built-dan-1') !== null).toBe(true);
    await c.fireEvent.press(rntl.screen.getByText('Continue'));
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
  });

  it('MatchPairs: a press on a matched card plays it and changes no match, selection or result (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MatchPairs, mpT('t7'), onComplete);
    await c.fireEvent.press(byId('match-bs-0'));
    await c.fireEvent.press(byId('match-en-0'));
    mockPlaySources = [];

    await c.fireEvent.press(byId('match-bs-0'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    expect(isMatchedCard('match-bs-0')).toBe(true);
    expect(isMatchedCard('match-en-0')).toBe(true);

    // The press selected nothing: the next English card and its Bosnian card still match.
    await c.fireEvent.press(byId('match-en-1'));
    await c.fireEvent.press(byId('match-bs-1'));
    expect(isMatchedCard('match-bs-1')).toBe(true);
    expect(isMatchedCard('match-en-1')).toBe(true);
    await c.fireEvent.press(byId('match-bs-2'));
    await c.fireEvent.press(byId('match-en-2'));
    await flush();
    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala'), f('hvala')]);
    await c.fireEvent.press(byId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('MatchPairs: a press on a Bosnian card during the wrong flash plays it and counts nothing; the result is false (A25-AC-4)', async () => {
    const c = load();
    const onComplete = jest.fn();
    await open(c, c.MatchPairs, mpT('t8'), onComplete);
    await c.fireEvent.press(byId('match-bs-0'));
    await c.fireEvent.press(byId('match-en-1'));
    mockPlaySources = [];

    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('hvala')]);
    await flush(600);
    // The flash cleared the selection and nothing is matched.
    expect(isMatchedCard('match-bs-0')).toBe(false);
    expect(isMatchedCard('match-bs-1')).toBe(false);
    await matchAll(c);
    await c.fireEvent.press(byId('continue-button'));
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
  });
});

describe('Autoplay off', () => {
  beforeEach(() => {
    mockStore.set(AUTOPLAY_KEY, 'off');
  });

  it('presses on a choice, a tile and a card still play and Check plays nothing (A25-AC-5)', async () => {
    const c = load();
    const r = await open(c, c.MultipleChoice, mcBs('t9'));
    await c.fireEvent.press(byId('choice-zdravo'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    await c.fireEvent.press(byId('choice-hvala'));
    expect(mockPlaySources).toEqual([f('hvala')]);
    await r.unmount();

    mockPlay.mockClear();
    mockPlaySources = [];
    const r2 = await open(c, c.WordBank, wbT('t10'));
    await c.fireEvent.press(byId('bank-dobar-0'));
    await c.fireEvent.press(byId('bank-dan-1'));
    expect(mockPlaySources).toEqual([f('dobar'), f('dan')]);
    mockPlay.mockClear();
    mockPlaySources = [];
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    await c.fireEvent.press(byId('built-dan-1'));
    expect(mockPlaySources).toEqual([f('dan')]);
    await r2.unmount();

    mockPlaySources = [];
    await open(c, c.MatchPairs, mpT('t11'));
    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('hvala')]);
  });
});

describe('One sound at a time', () => {
  it.each([
    ['MultipleChoice', 'MultipleChoice', () => mcBs('o1'), ['choice-zdravo', 'choice-hvala', 'choice-hvala'], ['zdravo', 'hvala', 'hvala']],
    ['WordBank', 'WordBank', () => wbT('o2'), ['bank-dobar-0', 'bank-dan-1', 'built-dan-1'], ['dobar', 'dan', 'dan']],
    ['MatchPairs', 'MatchPairs', () => mpT('o3'), ['match-bs-0', 'match-bs-1', 'match-bs-1'], ['zdravo', 'hvala', 'hvala']],
  ])('%s: one player; each press seeks to 0 and plays its URL; the same item twice plays twice (A25-AC-6)', async (_n, comp, make, ids, words) => {
    const c = load();
    await open(c, (c as any)[comp as string], (make as () => Exercise)());
    expect(mockPlayers).toBe(1);
    expect(mockEvents).toEqual([]);

    for (const id of ids as string[]) await c.fireEvent.press(byId(id));

    expect(mockEvents).toEqual(seekPlay(...(words as string[]).map(f)));
    expect(mockSeek.mock.calls.every((a) => a[0] === 0)).toBe(true);
    expect(mockPlay).toHaveBeenCalledTimes(3);
    expect(mockPlayers).toBe(1);
  });

  it('the prompt text and its speaker press play from the start too, on the same player (A25-AC-6)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcPrompt('o4'));
    await c.fireEvent.press(rntl.screen.getByText('dobar dan'));
    await c.fireEvent.press(speaker('dobar dan'));
    expect(mockEvents).toEqual(seekPlay(f('dobar dan'), f('dobar dan')));
    expect(mockPlayers).toBe(1);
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

  const pressAll = async (c: ReturnType<typeof load>, comp: string) => {
    if (comp === 'MultipleChoice') {
      for (const w of ['zdravo', 'hvala', 'molim']) {
        await c.fireEvent.press(byId(`choice-${w}`));
        expect(isSelected(`choice-${w}`)).toBe(true);
        expect(isEnabled('check-button')).toBe(true);
      }
      await c.fireEvent.press(rntl.screen.getByText('dobar dan'));
    } else if (comp === 'WordBank') {
      for (const t of ['bank-dobar-0', 'bank-dan-1', 'bank-molim-2']) {
        await c.fireEvent.press(byId(t));
        expect(rntl.screen.queryByTestId(t) === null).toBe(true);
        expect(rntl.screen.queryByTestId(t.replace('bank-', 'built-')) !== null).toBe(true);
      }
      await c.fireEvent.press(byId('built-dan-1'));
      expect(rntl.screen.queryByTestId('bank-dan-1') !== null).toBe(true);
    } else {
      for (const i of [0, 1, 2]) {
        await c.fireEvent.press(byId(`match-bs-${i}`));
        await c.fireEvent.press(byId(`match-en-${i}`));
        expect(isMatchedCard(`match-bs-${i}`)).toBe(true);
        expect(isMatchedCard(`match-en-${i}`)).toBe(true);
      }
      await c.fireEvent.press(byId('match-bs-0'));
      await flush();
    }
  };

  it.each([
    ['MultipleChoice', () => mc('n1', { wordAudio: ['dobar dan', 'zdravo', 'hvala'].map(placeholderItem) })],
    ['WordBank', () => wb('n2', { wordAudio: ['dobar', 'dan', 'dobar dan'].map(placeholderItem) })],
    ['MatchPairs', () => mp('n3', { wordAudio: ['zdravo', 'hvala'].map(placeholderItem) })],
    ['MultipleChoice', () => mc('n4', { wordAudio: undefined })],
    ['WordBank', () => wb('n5', { wordAudio: undefined })],
    ['MatchPairs', () => mp('n6', { wordAudio: undefined })],
  ])('%s with only placeholder entries or no wordAudio: each press does its normal action, plays nothing and creates no player source (A25-AC-7)', async (name, make) => {
    const c = load();
    await open(c, (c as any)[name as string], (make as () => Exercise)());
    expect(allSpeakers().length).toBe(0);
    await pressAll(c, name as string);
    expect(allSpeakers().length).toBe(0);
    expect(mockPlay).not.toHaveBeenCalled();
    expect(mockPlaySources).toEqual([]);
    expect(nonNullSources()).toEqual([]);
    expect(mockPlayers).toBe(0);
  });
});

describe('The voice', () => {
  it.each([
    ['female', f],
    ['male', m],
  ])('with %s voice a press on a choice, a tile and a card plays that voice URL (A25-AC-8)', async (setting, pick) => {
    mockStore.set(VOICE_KEY, setting);
    const want = pick as (t: string) => string;
    const c = load();
    const r = await open(c, c.MultipleChoice, mcBs('vo1'));
    for (const w of ['zdravo', 'hvala']) {
      mockPlaySources = [];
      await c.fireEvent.press(byId(`choice-${w}`));
      expect(mockPlaySources).toEqual([want(w)]);
    }
    await r.unmount();

    const r2 = await open(c, c.WordBank, wbT('vo2'));
    mockPlaySources = [];
    await c.fireEvent.press(byId('bank-dobar-0'));
    expect(mockPlaySources).toEqual([want('dobar')]);
    await r2.unmount();

    await open(c, c.MatchPairs, mpT('vo3'));
    mockPlaySources = [];
    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([want('hvala')]);
  });
});

describe('Match pairs, an English card with an item (A26-AC-3)', () => {
  it('an English card whose text has a playable item plays nothing, alone and as the second card of a match; its Bosnian partner plays (A25-AC-3)', async () => {
    const c = load();
    await open(c, c.MatchPairs, mpT('t12', { wordAudio: [item('zdravo'), item('hvala'), item('hello'), item('thanks')] }));

    // Alone: selected, nothing plays.
    await c.fireEvent.press(byId('match-en-0'));
    expect(mockPlaySources).toEqual([]);
    expect(mockPlay).not.toHaveBeenCalled();

    // Its Bosnian partner plays and matches.
    await c.fireEvent.press(byId('match-bs-0'));
    expect(mockPlaySources).toEqual([f('zdravo')]);
    expect(isMatchedCard('match-bs-0')).toBe(true);
    expect(isMatchedCard('match-en-0')).toBe(true);

    // As the second card of a match: the Bosnian card plays, the English card then plays nothing.
    await c.fireEvent.press(byId('match-bs-1'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    await c.fireEvent.press(byId('match-en-1'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    expect(isMatchedCard('match-en-1')).toBe(true);

    // A matched English card plays nothing either.
    await c.fireEvent.press(byId('match-en-0'));
    expect(mockPlaySources).toEqual([f('zdravo'), f('hvala')]);
    expect(mockPlay).toHaveBeenCalledTimes(2);
  });
});
