/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any */
import * as ReactNs from 'react';
import * as rntl from '@testing-library/react-native';
import type { Exercise } from '../src/types/api';

// A19: the "Play audio automatically" setting, the play on open and after Check,
// the settings read first, the placeholders, a lesson, the web guard, the sign-out.
//
// Modules are required lazily, in a fresh module registry per test (load()), so a
// missing store or prop fails each case on its own and a "fresh store" is another
// load() over the same in-memory device store.

jest.setTimeout(30000);

const AUTOPLAY_KEY = 'ljiljan.setting.autoplayAudio';
const VOICE_KEY = 'ljiljan.setting.lessonVoice';
const ACCESS_KEY = 'ljiljan.accessToken';
const REFRESH_KEY = 'ljiljan.refreshToken';

const FEMALE_ID = 'bs-BA-VesnaNeural';
const MALE_ID = 'bs-BA-GoranNeural';

const url = (name: string) => `https://example.test/audio/${name}.mp3`;
const placeholder = (name: string) => `PLACEHOLDER://${name}.mp3`;

// The device store: one in-memory map of every key.
const mockStore = new Map<string, string>();
// The latest source useAudioPlayer received, and the source at each play call.
let mockCurrentSource: unknown = null;
let mockPlaySources: unknown[] = [];
let mockLoaded = true;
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
      mockCurrentSource = source;
      const ref = R.useRef(null);
      if (ref.current === null) {
        ref.current = {
          seekTo: (...a: unknown[]) => mockSeek(...a),
          replace: jest.fn(),
          play: (...a: unknown[]) => {
            mockPlaySources.push(mockCurrentSource);
            return mockPlay(...a);
          },
        };
      }
      return ref.current;
    }),
    // A new object per call: every render is a status update.
    useAudioPlayerStatus: jest.fn(() => ({ playing: false, isLoaded: mockLoaded })),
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
    ListenChoose: require('../src/features/lesson/exercises/ListenChoose').ListenChoose,
    Speak: require('../src/features/lesson/exercises/Speak').Speak,
    RecordExercise: require('../src/features/pronunciation/RecordExercise').RecordExercise,
    LessonRunnerScreen: require('../src/features/lesson/LessonRunnerScreen').LessonRunnerScreen,
    ProfileScreen: require('../app/(tabs)/profile').default,
    rq: require('@tanstack/react-query'),
    authStore: () => require('../src/state/authStore').useAuthStore,
  };
}

type Ctx = ReturnType<typeof load>;

const bothVoices = (name: string) => [
  { voice: FEMALE_ID, url: url(`${name}-f`) },
  { voice: MALE_ID, url: url(`${name}-m`) },
];

function listen(id: string, extra: Record<string, unknown>): Exercise {
  return {
    id,
    lessonId: 'al-lesson',
    orderIndex: 0,
    type: 'listen_choose',
    reviewStatus: 'unreviewed',
    payload: { prompt: `Prompt ${id}`, answer: 'zdravo', choices: ['zdravo', 'hvala'], ...extra },
  } as Exercise;
}

function speak(id: string, extra: Record<string, unknown>): Exercise {
  return {
    id,
    lessonId: 'al-lesson',
    orderIndex: 0,
    type: 'speak',
    reviewStatus: 'unreviewed',
    payload: { prompt: 'Say it', targetPhrase: 'Dobar dan', ...extra },
  } as Exercise;
}

const flush = (ms = 80) =>
  rntl.act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const isEnabled = (testID: string) => rntl.screen.getByTestId(testID).props.accessibilityState?.disabled !== true;

function profileEl(c: Ctx) {
  return c.h(
    c.rq.QueryClientProvider,
    { client: new c.rq.QueryClient({ defaultOptions: { queries: { retry: false } } }) },
    c.h(c.ProfileScreen)
  );
}

const switchEl = () => rntl.screen.getByRole('switch', { name: 'Play audio automatically' });
const checked = () => switchEl().props.accessibilityState?.checked === true;

let errorSpy: jest.SpyInstance;

beforeEach(() => {
  mockStore.clear();
  mockCurrentSource = null;
  mockPlaySources = [];
  mockLoaded = true;
  mockSeek.mockClear();
  mockPlay.mockReset();
  mockExercises = [];
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe('Profile', () => {
  it('Play audio automatically is a switch, checked, after Lesson voice; pressing it saves only off under the autoplay key; a fresh store reads off; an unknown value reads on (A19-AC-1)', async () => {
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');

    const first = load();
    await first.render(profileEl(first));
    expect(rntl.screen.getByText('Settings')).toBeTruthy();
    expect(rntl.screen.getByText('Lesson voice')).toBeTruthy();
    expect(checked()).toBe(true);

    // The switch comes after "Lesson voice" in the tree.
    const order: string[] = [];
    const walk = (n: any) => {
      if (n === null || typeof n !== 'object') {
        if (typeof n === 'string') order.push(n);
        return;
      }
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.props?.accessibilityLabel) order.push(String(n.props.accessibilityLabel));
      (n.children ?? []).forEach(walk);
    };
    walk(rntl.screen.toJSON());
    expect(order.indexOf('Lesson voice')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('Play audio automatically')).toBeGreaterThan(order.indexOf('Lesson voice'));

    await rntl.waitFor(() => expect(checked()).toBe(true));
    const before = new Map(mockStore);
    await first.fireEvent.press(switchEl());
    await first.waitFor(() => expect(mockStore.get(AUTOPLAY_KEY)).toBe('off'));
    await first.waitFor(() => expect(checked()).toBe(false));
    const changed = [...mockStore.keys()].filter((k) => mockStore.get(k) !== before.get(k));
    expect(changed).toEqual([AUTOPLAY_KEY]);
    expect([...before.keys()].every((k) => mockStore.has(k))).toBe(true);
    await rntl.screen.unmount();

    // A fresh store loaded from the saved value reads off.
    const second = load();
    await second.render(profileEl(second));
    await second.waitFor(() => expect(checked()).toBe(false));
    await rntl.screen.unmount();

    // A saved value that is not on or off reads as on.
    mockStore.set(AUTOPLAY_KEY, 'loud');
    const secure = require('expo-secure-store');
    secure.getItemAsync.mockClear();
    const third = load();
    await third.render(profileEl(third));
    await third.waitFor(() => expect(require('expo-secure-store').getItemAsync).toHaveBeenCalledWith(AUTOPLAY_KEY));
    await flush();
    expect(checked()).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('the autoplay row is one accessible switch: no other accessible switch inside it, and no inner control toggles the setting on its own (A19-AC-1)', async () => {
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');
    const c = load();
    await c.render(profileEl(c));
    await rntl.waitFor(() => expect(checked()).toBe(true));

    const row = switchEl();
    // No second accessible switch inside the labelled one (hidden ones are excluded by default).
    const inner = rntl.within(row).queryAllByRole('switch');
    expect(inner.filter((e: any) => e !== row).length).toBe(0);

    // No descendant host element toggles the setting by itself.
    const before = new Map(mockStore);
    const walk = (e: any) => {
      for (const child of e.children ?? []) {
        if (typeof child === 'string') continue;
        if (typeof child.props?.onValueChange === 'function') {
          rntl.fireEvent(child, 'valueChange', false);
        }
        walk(child);
      }
    };
    walk(row);
    await flush();
    expect(mockStore.get(AUTOPLAY_KEY)).toBe(before.get(AUTOPLAY_KEY));
    expect(checked()).toBe(true);
  });

  it('the autoplay row has no inner switch, even hidden, and exposes its checked state as aria-checked for the web (A19-AC-1)', async () => {
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');
    const c = load();
    await c.render(profileEl(c));
    await rntl.waitFor(() => expect(checked()).toBe(true));

    const row = switchEl();
    // react-native-web ignores the hiding props, so no switch may sit inside the row at all.
    const inner = rntl.within(row).queryAllByRole('switch', { includeHiddenElements: true });
    expect(inner.filter((e: any) => e !== row).length).toBe(0);

    // The web build gets its checked state from aria-checked.
    expect(switchEl().props['aria-checked']).toBe(true);
    await c.fireEvent.press(switchEl());
    await c.waitFor(() => expect(checked()).toBe(false));
    expect(switchEl().props['aria-checked']).toBe(false);
  });

  it('the autoplay switch is itself the pressable: it carries its own press handlers and no ancestor in its row handles presses for it (A19-AC-1)', async () => {
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');
    const c = load();
    await c.render(profileEl(c));
    await rntl.waitFor(() => expect(checked()).toBe(true));

    // One element carries the role, the press handlers (a TalkBack click targets it) and the label.
    const el = switchEl();
    expect(typeof el.props.onClick).toBe('function');
    expect(typeof el.props.onResponderRelease).toBe('function');

    // No host ancestor, up to the Card that holds the row, handles presses on its behalf
    // (a click on the child is ignored by a pressable parent; a web parent is a second Tab stop).
    const handlers = (e: any) =>
      ['onClick', 'onResponderRelease', 'onResponderGrant', 'onStartShouldSetResponder'].filter(
        (k) => typeof e.props?.[k] === 'function',
      );
    const nested: string[] = [];
    for (let a = el.parent; a && a.parent; a = a.parent) {
      // Stop at the first ancestor that also holds the other settings: the row's siblings.
      if (rntl.within(a).queryAllByText('Lesson voice').length > 0) break;
      const hs = handlers(a);
      if (hs.length > 0) nested.push(`${String(a.type)}:${hs.join(',')}`);
    }
    expect(nested).toEqual([]);

    // Pressing it still toggles the setting.
    await c.fireEvent.press(el);
    await c.waitFor(() => expect(checked()).toBe(false));
  });
});

describe('Autoplay on open', () => {
  it('ListenChoose plays once on open on the chosen URL; a re-render and a status update play no more; the play button seeks to 0 and plays again (A19-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, ListenChoose } = load();
    const el = () => h(ListenChoose, { exercise: listen('ao1', { audio: bothVoices('ao1') }), onComplete: jest.fn() });

    const r = await render(el());
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    expect(mockPlaySources).toEqual([url('ao1-f')]);

    await r.rerender(el());
    await r.rerender(el());
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);

    mockSeek.mockClear();
    await fireEvent.press(rntl.screen.getByTestId('play-audio'));
    expect(mockSeek).toHaveBeenCalledWith(0);
    expect(mockPlay).toHaveBeenCalledTimes(2);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('Speak plays once on open on the chosen URL; a re-render and a status update play no more; the play button seeks to 0 and plays again (A19-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, Speak } = load();
    const el = () => h(Speak, { exercise: speak('ao2', { audio: bothVoices('ao2') }), onComplete: jest.fn() });

    const r = await render(el());
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    expect(mockPlaySources).toEqual([url('ao2-f')]);

    await r.rerender(el());
    await r.rerender(el());
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);

    mockSeek.mockClear();
    await fireEvent.press(rntl.screen.getByTestId('play-reference'));
    expect(mockSeek).toHaveBeenCalledWith(0);
    expect(mockPlay).toHaveBeenCalledTimes(2);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('RecordExercise without autoPlay plays nothing on open, with the setting on (A19-AC-2)', async () => {
    const { h, render, RecordExercise } = load();
    await render(
      h(RecordExercise, { targetPhrase: 'Dobar dan', audioUrl: url('re1'), exerciseId: 're1', onComplete: jest.fn() })
    );
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
  });
});

describe('Not before loaded', () => {
  it('ListenChoose: with isLoaded false no play is called; when the status turns loaded, one is (A19-AC-2)', async () => {
    const { h, render, waitFor, ListenChoose } = load();
    const el = () => h(ListenChoose, { exercise: listen('nl1', { audio: bothVoices('nl1') }), onComplete: jest.fn() });
    mockLoaded = false;

    const r = await render(el());
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();

    mockLoaded = true;
    await r.rerender(el());
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    expect(mockPlaySources).toEqual([url('nl1-f')]);
    await r.rerender(el());
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it('Speak: with isLoaded false no play is called; when the status turns loaded, one is (A19-AC-2)', async () => {
    const { h, render, waitFor, Speak } = load();
    const el = () => h(Speak, { exercise: speak('nl2', { audio: bothVoices('nl2') }), onComplete: jest.fn() });
    mockLoaded = false;

    const r = await render(el());
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();

    mockLoaded = true;
    await r.rerender(el());
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    expect(mockPlaySources).toEqual([url('nl2-f')]);
    await r.rerender(el());
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });
});

describe('Settings read first', () => {
  it('With fresh stores and off saved, no play is called at any point, in ListenChoose and Speak (A19-AC-3)', async () => {
    mockStore.set(AUTOPLAY_KEY, 'off');
    const a = load();
    const r = await a.render(a.h(a.ListenChoose, { exercise: listen('sr1', { audio: bothVoices('sr1') }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    await r.unmount();

    const b = load();
    await b.render(b.h(b.Speak, { exercise: speak('sr2', { audio: bothVoices('sr2') }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('With fresh stores, male saved and the autoplay setting missing, the one play is on the male URL and none on the female (A19-AC-3)', async () => {
    mockStore.set(VOICE_KEY, 'male');
    const a = load();
    const r = await a.render(a.h(a.ListenChoose, { exercise: listen('sr3', { audio: bothVoices('sr3') }), onComplete: jest.fn() }));
    await a.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlaySources).toEqual([url('sr3-m')]);
    expect(mockPlaySources).not.toContain(url('sr3-f'));
    await r.unmount();

    mockPlay.mockClear();
    mockPlaySources = [];
    const b = load();
    await b.render(b.h(b.Speak, { exercise: speak('sr4', { audio: bothVoices('sr4') }), onComplete: jest.fn() }));
    await b.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlaySources).toEqual([url('sr4-m')]);
    expect(mockPlaySources).not.toContain(url('sr4-f'));
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('The setting off', () => {
  beforeEach(() => {
    mockStore.set(AUTOPLAY_KEY, 'off');
  });

  it('ListenChoose: no play on open, none on Check, the play button is enabled and plays on a press (A19-AC-5)', async () => {
    const { h, render, fireEvent, ListenChoose } = load();
    await render(h(ListenChoose, { exercise: listen('so1', { audio: bothVoices('so1') }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();

    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();

    expect(isEnabled('play-audio')).toBe(true);
    await fireEvent.press(rntl.screen.getByTestId('play-audio'));
    expect(mockSeek).toHaveBeenCalledWith(0);
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([url('so1-f')]);
  });

  it('Speak: no play on open, the play button is enabled and plays on a press (A19-AC-5)', async () => {
    const { h, render, fireEvent, Speak } = load();
    await render(h(Speak, { exercise: speak('so2', { audio: bothVoices('so2') }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();

    expect(isEnabled('play-reference')).toBe(true);
    await fireEvent.press(rntl.screen.getByTestId('play-reference'));
    expect(mockSeek).toHaveBeenCalledWith(0);
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([url('so2-f')]);
  });
});

describe('The answer after Check', () => {
  it.each([
    ['right', 'choice-zdravo'],
    ['wrong', 'choice-hvala'],
  ])('with the setting on, Check after the %s choice seeks to 0 and calls play once more, from the press (A19-AC-4)', async (_name, choice) => {
    const { h, render, fireEvent, waitFor, ListenChoose } = load();
    await render(h(ListenChoose, { exercise: listen('ck1', { audio: bothVoices('ck1') }), onComplete: jest.fn() }));
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    mockSeek.mockClear();
    mockPlay.mockClear();
    mockPlaySources = [];

    await fireEvent.press(rntl.screen.getByTestId(choice));
    expect(mockPlay).not.toHaveBeenCalled();
    await fireEvent.press(rntl.screen.getByText('Check'));
    // Called from the Check press itself, not from a later effect.
    expect(mockSeek).toHaveBeenCalledWith(0);
    expect(mockPlay).toHaveBeenCalledTimes(1);

    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([url('ck1-f')]);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('Placeholders', () => {
  it('with only PLACEHOLDER URLs no play is called, Audio not available yet shows and no console.error is logged (A19-AC-5)', async () => {
    const audio = [
      { voice: FEMALE_ID, url: placeholder('ph-f') },
      { voice: MALE_ID, url: placeholder('ph-m') },
    ];
    const { h, render, fireEvent, ListenChoose, Speak } = load();

    const a = await render(h(ListenChoose, { exercise: listen('ph1', { audio }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    expect(rntl.screen.getByText('Audio not available yet')).toBeTruthy();
    // Check plays nothing either.
    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    await a.unmount();

    await render(h(Speak, { exercise: speak('ph2', { audio }), onComplete: jest.fn() }));
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('A lesson', () => {
  it('a listen_choose then a speak exercise: the first plays once on open; after Check and Continue the second plays once on open (A19-AC-2)', async () => {
    const { h, render, fireEvent, waitFor, LessonRunnerScreen } = load();
    mockStore.set(VOICE_KEY, 'female');
    mockExercises = [listen('le1', { audio: bothVoices('le1') }), speak('le2', { audio: bothVoices('le2') })];

    await render(h(LessonRunnerScreen, { lessonId: 'al-lesson' }));
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([url('le1-f')]);

    await fireEvent.press(rntl.screen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntl.screen.getByText('Check'));
    mockPlay.mockClear();
    mockPlaySources = [];
    await fireEvent.press(rntl.screen.getByText('Continue'));
    await waitFor(() => expect(rntl.screen.getByTestId('play-reference')).toBeTruthy());
    await waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(mockPlaySources).toEqual([url('le2-f')]);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('Web', () => {
  const platformDesc = Object.getOwnPropertyDescriptor(sharedRN.Platform, 'OS');
  const navigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let rejections: unknown[] = [];
  const onRejection = (e: unknown) => {
    rejections.push(e);
  };

  function setActivation(value: { hasBeenActive: boolean } | undefined) {
    // A navigator of its own, so the real one (if any) is untouched.
    const nav = value === undefined ? {} : { userActivation: value };
    Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  }

  beforeEach(() => {
    rejections = [];
    Object.defineProperty(sharedRN.Platform, 'OS', { value: 'web', configurable: true, writable: true });
    process.on('unhandledRejection', onRejection);
  });

  afterEach(() => {
    process.off('unhandledRejection', onRejection);
    if (platformDesc) Object.defineProperty(sharedRN.Platform, 'OS', platformDesc);
    if (navigatorDesc) Object.defineProperty(globalThis, 'navigator', navigatorDesc);
    else delete (globalThis as any).navigator;
  });

  const exercises = (c: Ctx, tag: string) => [
    { name: 'ListenChoose', btn: 'play-audio', el: () => c.h(c.ListenChoose, { exercise: listen(`${tag}1`, { audio: bothVoices(`${tag}1`) }), onComplete: jest.fn() }) },
    { name: 'Speak', btn: 'play-reference', el: () => c.h(c.Speak, { exercise: speak(`${tag}2`, { audio: bothVoices(`${tag}2`) }), onComplete: jest.fn() }) },
  ];

  it.each(['ListenChoose', 'Speak'])('%s: with hasBeenActive false no play is called on open; the button is enabled and plays on a press (A19-AC-6)', async (name) => {
    const c = load();
    const ex = exercises(c, 'wa').find((e) => e.name === name)!;
    setActivation({ hasBeenActive: false });
    await c.render(ex.el());
    await flush();
    expect(mockPlay).not.toHaveBeenCalled();
    expect(isEnabled(ex.btn)).toBe(true);
    await c.fireEvent.press(rntl.screen.getByTestId(ex.btn));
    expect(mockPlay).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it.each(['ListenChoose', 'Speak'])('%s: with hasBeenActive true, play is called once on open (A19-AC-6)', async (name) => {
    const c = load();
    const ex = exercises(c, 'wb').find((e) => e.name === name)!;
    setActivation({ hasBeenActive: true });
    await c.render(ex.el());
    await c.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it.each(['ListenChoose', 'Speak'])('%s: with no navigator.userActivation, play is called once on open (A19-AC-6)', async (name) => {
    const c = load();
    const ex = exercises(c, 'wc').find((e) => e.name === name)!;
    setActivation(undefined);
    await c.render(ex.el());
    await c.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
    await flush();
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  const failures: [string, () => unknown][] = [
    ['throws', () => { throw new Error('NotAllowedError'); }],
    ['returns a rejected promise', () => Promise.reject(new Error('NotAllowedError'))],
  ];

  describe.each(failures)('when play %s', (_label, failing) => {
    it.each(['ListenChoose', 'Speak'])('%s: nothing is logged, no unhandled rejection, the button is enabled and plays on a press (A19-AC-6)', async (name) => {
      const c = load();
      const ex = exercises(c, 'wd').find((e) => e.name === name)!;
      setActivation({ hasBeenActive: true });
      mockPlay.mockImplementation(failing);

      await c.render(ex.el());
      await c.waitFor(() => expect(mockPlay).toHaveBeenCalledTimes(1));
      await flush();
      await new Promise((r) => setImmediate(r));
      expect(mockPlay).toHaveBeenCalledTimes(1);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(rejections).toEqual([]);
      expect(isEnabled(ex.btn)).toBe(true);

      // The learner's press: the player works now.
      mockPlay.mockReset();
      await c.fireEvent.press(rntl.screen.getByTestId(ex.btn));
      expect(mockPlay).toHaveBeenCalledTimes(1);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(rejections).toEqual([]);
    });
  });
});

describe('Sign-out', () => {
  it('with the setting off and tokens saved, logout leaves the store off and the key in the map, the tokens gone (A19-AC-1)', async () => {
    mockStore.set(AUTOPLAY_KEY, 'off');
    mockStore.set(ACCESS_KEY, 'access');
    mockStore.set(REFRESH_KEY, 'refresh');

    const a = load();
    await a.render(profileEl(a));
    await a.waitFor(() => expect(checked()).toBe(false));

    await a.authStore().getState().logout();
    await flush();

    expect(checked()).toBe(false);
    expect(mockStore.get(AUTOPLAY_KEY)).toBe('off');
    expect(mockStore.has(ACCESS_KEY)).toBe(false);
    expect(mockStore.has(REFRESH_KEY)).toBe(false);
    await rntl.screen.unmount();

    // A fresh store still reads off.
    const b = load();
    await b.render(profileEl(b));
    await b.waitFor(() => expect(checked()).toBe(false));
  });
});
