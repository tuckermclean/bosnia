/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
import * as ReactNs from 'react';
import * as rntl from '@testing-library/react-native';
import type { Exercise } from '../src/types/api';

// A26: the prompt of a multiple choice with a playable entry is one button named `Play <prompt>`
// holding the text; a choice, tile or card reports `disabled` after Check (matched, for a card) only
// when a press plays nothing.
//
// Modules are required lazily, in a fresh module registry per test (load()), as A25's test does.

jest.setTimeout(30000);

const FEMALE_ID = 'bs-BA-VesnaNeural';
const MALE_ID = 'bs-BA-GoranNeural';

const url = (name: string) => `https://example.test/audio/${name}.mp3`;

// The device store: one in-memory map of every key.
const mockStore = new Map<string, string>();
// The source at each play call; every source a player was given.
let mockPlaySources: unknown[] = [];
let mockAllSources: unknown[] = [];
let mockPlayers = 0;
const mockPlay = jest.fn();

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
          seekTo: jest.fn(),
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
    MultipleChoice: require('../src/features/lesson/exercises/MultipleChoice').MultipleChoice,
    WordBank: require('../src/features/lesson/exercises/WordBank').WordBank,
    MatchPairs: require('../src/features/lesson/exercises/MatchPairs').MatchPairs,
  };
}

const item = (text: string) => ({
  text,
  audio: [
    { voice: FEMALE_ID, url: url(`${text.replace(/\s+/g, '-')}-f`) },
    { voice: MALE_ID, url: url(`${text.replace(/\s+/g, '-')}-m`) },
  ],
});
const f = (text: string) => url(`${text.replace(/\s+/g, '-')}-f`);

function ex(type: string, id: string, payload: Record<string, unknown>): Exercise {
  return { id, lessonId: 'a11y-lesson', orderIndex: 0, type, reviewStatus: 'unreviewed', payload } as unknown as Exercise;
}

const flush = (ms = 80) =>
  rntl.act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

let errorSpy: jest.SpyInstance;

beforeEach(() => {
  mockStore.clear();
  mockPlaySources = [];
  mockAllSources = [];
  mockPlayers = 0;
  mockPlay.mockReset();
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  const calls = errorSpy.mock.calls.length;
  errorSpy.mockRestore();
  expect(calls).toBe(0);
});

async function open(c: ReturnType<typeof load>, comp: any, exercise: Exercise, onComplete: any = jest.fn()) {
  const r = await c.render(c.h(comp, { exercise, onComplete }));
  await flush();
  return r;
}

const press = (el: any) => rntl.fireEvent.press(el);
const byId = (testID: string) => rntl.screen.getByTestId(testID);
const isDisabled = (testID: string) => byId(testID).props.accessibilityState?.disabled === true;
const isSelected = (testID: string) => byId(testID).props.accessibilityState?.selected === true;
const isEnabled = (testID: string) => byId(testID).props.accessibilityState?.disabled !== true;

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

// An en->bs multiple choice: choices zdravo and hvala have items, molim has none; the prompt has none.
function mcBs(id: string) {
  return ex('multiple_choice', id, {
    prompt: 'Hello',
    answer: 'zdravo',
    choices: ['zdravo', 'hvala', 'molim'],
    wordAudio: [item('zdravo'), item('hvala')],
  });
}

describe('The prompt is a button', () => {
  it('a prompt with an item is inside exactly one button named Play <prompt>; pressing it plays the URL and selects no choice (A26-AC-1)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcPrompt('p1'));

    const buttons = rntl.screen.getAllByRole('button', { name: 'Play dobar dan' });
    expect(buttons.length).toBe(1);
    expect(rntl.within(buttons[0]).getByText('dobar dan') !== null).toBe(true);
    expect(mockPlay).not.toHaveBeenCalled();

    await c.fireEvent.press(buttons[0]);
    expect(mockPlaySources).toEqual([f('dobar dan')]);
    for (const w of ['good day', 'thanks', 'please']) expect(isSelected(`choice-${w}`)).toBe(false);
    expect(isDisabled('check-button')).toBe(true);
  });

  it('a prompt without an item is inside no button and has no Play button (A26-AC-1)', async () => {
    const c = load();
    const r1 = await open(c, c.MultipleChoice, mcBs('p2'));
    expect(rntl.screen.queryByRole('button', { name: 'Play Hello' })).toBeNull();
    for (const b of rntl.screen.queryAllByRole('button')) {
      expect(rntl.within(b).queryByText('Hello')).toBeNull();
    }

    await r1.unmount();
    await open(c, c.MultipleChoice, mcPrompt('p3', { wordAudio: [item('thanks')] }));
    expect(rntl.screen.queryByRole('button', { name: 'Play dobar dan' })).toBeNull();
    for (const b of rntl.screen.queryAllByRole('button')) {
      expect(rntl.within(b).queryByText('dobar dan')).toBeNull();
    }
  });
});

describe('Disabled only when silent', () => {
  it('MultipleChoice: before Check no choice is disabled; after Check a choice with an item is not, one without is (A26-AC-2)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcBs('d1'));
    for (const w of ['zdravo', 'hvala', 'molim']) expect(isEnabled(`choice-${w}`)).toBe(true);

    await c.fireEvent.press(byId('choice-molim'));
    for (const w of ['zdravo', 'hvala', 'molim']) expect(isEnabled(`choice-${w}`)).toBe(true);

    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(isEnabled('choice-zdravo')).toBe(true);
    expect(isEnabled('choice-hvala')).toBe(true);
    expect(isDisabled('choice-molim')).toBe(true);
  });

  it('MultipleChoice: after Check English choices without an item report disabled (A26-AC-2)', async () => {
    const c = load();
    await open(c, c.MultipleChoice, mcPrompt('d1b'));
    await c.fireEvent.press(byId('choice-thanks'));
    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    for (const w of ['good day', 'thanks', 'please']) expect(isDisabled(`choice-${w}`)).toBe(true);
  });

  it('WordBank: after Check tiles with an item, in the bank and the answer line, are not disabled and the others are (A26-AC-2)', async () => {
    const c = load();
    const exercise = ex('word_bank', 'd2', {
      prompt: 'Good day',
      answer: 'dobar dan',
      choices: ['dobar', 'dan', 'molim', 'pa'],
      wordAudio: [item('dobar'), item('dan'), item('dobar dan')],
    });
    await open(c, c.WordBank, exercise);
    for (const t of ['bank-dobar-0', 'bank-dan-1', 'bank-molim-2', 'bank-pa-3']) expect(isEnabled(t)).toBe(true);

    await c.fireEvent.press(byId('bank-dobar-0'));
    await c.fireEvent.press(byId('bank-molim-2'));
    for (const t of ['built-dobar-0', 'built-molim-2', 'bank-dan-1', 'bank-pa-3']) expect(isEnabled(t)).toBe(true);

    await c.fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(isEnabled('built-dobar-0')).toBe(true);
    expect(isEnabled('bank-dan-1')).toBe(true);
    expect(isDisabled('built-molim-2')).toBe(true);
    expect(isDisabled('bank-pa-3')).toBe(true);
  });

  it('MatchPairs: once matched a Bosnian card with an item is not disabled, a Bosnian card without one and the English cards are; unmatched cards are not (A26-AC-2)', async () => {
    const c = load();
    const exercise = ex('match_pairs', 'd3', {
      prompt: 'Match the pairs',
      pairs: [
        { bs: 'zdravo', en: 'hello' },
        { bs: 'hvala', en: 'thanks' },
        { bs: 'molim', en: 'please' },
      ],
      wordAudio: [item('zdravo'), item('hvala')],
    });
    await open(c, c.MatchPairs, exercise);
    for (const k of ['bs-0', 'bs-1', 'bs-2', 'en-0', 'en-1', 'en-2']) expect(isEnabled(`match-${k}`)).toBe(true);

    await c.fireEvent.press(byId('match-bs-0'));
    await c.fireEvent.press(byId('match-en-0'));
    expect(isEnabled('match-bs-0')).toBe(true);
    expect(isDisabled('match-en-0')).toBe(true);
    for (const k of ['bs-1', 'bs-2', 'en-1', 'en-2']) expect(isEnabled(`match-${k}`)).toBe(true);

    for (const i of [1, 2]) {
      await c.fireEvent.press(byId(`match-bs-${i}`));
      await c.fireEvent.press(byId(`match-en-${i}`));
    }
    await flush();
    expect(isEnabled('match-bs-0')).toBe(true);
    expect(isEnabled('match-bs-1')).toBe(true);
    expect(isDisabled('match-bs-2')).toBe(true);
    for (const i of [0, 1, 2]) expect(isDisabled(`match-en-${i}`)).toBe(true);
  });
});
