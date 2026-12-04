import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProfileScreen from '../app/(tabs)/profile';
import { useAuthStore } from '@/state/authStore';
import { clearTokens } from '@/api/tokenStorage';
import type { User } from '@/types/api';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/hooks/useCourses', () => ({
  useCourses: jest.fn(() => ({ isLoading: false, isError: false, data: [] })),
}));
jest.mock('@/hooks/useProgress', () => ({
  useProgress: jest.fn(() => ({ isLoading: false, isError: false, data: undefined })),
}));

// No secure store: token clearing is a mock.
jest.mock('@/api/tokenStorage', () => ({
  ...jest.requireActual('@/api/tokenStorage'),
  saveTokens: jest.fn(),
  clearTokens: jest.fn(() => Promise.resolve()),
}));

describe('A07-AC-8 pin: Profile Log out', () => {
  it('A07-AC-8: pressing Log out signs the user out (tokens cleared, user dropped)', async () => {
    const user = { id: 'u1', email: 'ana@example.com' } as unknown as User;
    useAuthStore.setState({ status: 'authenticated', user, error: null });
    (clearTokens as jest.Mock).mockClear();

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <ProfileScreen />
      </QueryClientProvider>,
    );

    await fireEvent.press(screen.getByTestId('logout-button'));

    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
    expect(useAuthStore.getState().status).toBe('unauthenticated');
    expect(clearTokens).toHaveBeenCalledTimes(1);
  });
});

// ===========================================================================
// A16 tutor-hints-ui (A16-AC-1 .. A16-AC-5)
//
// Modules A16 adds are required at run time inside each case (never imported
// at the top), so while they are missing each case fails on its own line.
//
// Module API the tests fix (the implementer follows it):
//
//   app/src/features/tutor/hintsSetting.ts
//     readHintsChoice(): Promise<boolean | null>      the stored choice, null if none
//     writeHintsChoice(value: boolean): Promise<void>
//     hintsDefaultForLevel(level: CefrLevel): boolean  on at A1, off at A2/B1/B2
//     useHintsSetting(level?: CefrLevel): {
//       hints: boolean;      // effective value (off from B1 up whatever is stored)
//       applies: boolean;    // the switch applies at the level (A1 and A2)
//       ready: boolean;      // the stored choice has been read
//       setHints(value: boolean): Promise<void>;  // writes the store, updates hints
//     }
//     An undefined level counts as A1 (as deriveLearnerLevel falls back to A1).
//
//   app/src/features/tutor/TutorTranscript.tsx
//     default export TutorTranscript({ lines, hints })
//       lines: { id: string; text: string }[]    the tutor's transcribed lines
//       hints: { text: string; reply: string }[] the hints received so far
//       renders each line and under it its hints, each hint a testID "tutor-hint"
//     named export pairHints(lines, hints): string[][]
//       one array of hint texts per line (same length and order as lines); a
//       hint belongs to the newest line whose text, spaces collapsed and trimmed,
//       is the hint's reply or a non-empty start of it; a hint with no line yet
//       is in no array.
//
//   Profile switch: an RN <Switch testID="english-hints-switch"> (value, onValueChange),
//   with the label text "English hints" and a caption Text testID="english-hints-caption".
// ===========================================================================

import { act, renderHook, within } from '@testing-library/react-native';

jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => mockSecureGet(key),
  setItemAsync: (key: string, value: string) => mockSecureSet(key, value),
  deleteItemAsync: (key: string) => mockSecureDelete(key),
}));

const mockSecureData = new Map<string, string>();
let mockSecureGate: Promise<void> | null = null;
const mockSecureGet = jest.fn(async (key: string) => {
  if (mockSecureGate) await mockSecureGate;
  return mockSecureData.has(key) ? (mockSecureData.get(key) as string) : null;
});
const mockSecureSet = jest.fn(async (key: string, value: string) => {
  mockSecureData.set(key, value);
});
const mockSecureDelete = jest.fn(async (key: string) => {
  mockSecureData.delete(key);
});

const mockStartSession = jest.fn();
jest.mock('@/api', () => ({
  ...jest.requireActual('@/api'),
  tutorApi: { startTutorSession: (...args: unknown[]) => mockStartSession(...args) },
}));

const mockHintRoomProps = jest.fn();
const mockHintRoom = { disconnect: jest.fn() };
const mockDataChannel = jest.fn();
let mockHintAgent: { state: string; agentTranscriptions: { id: string; text: string }[] } = {
  state: 'listening',
  agentTranscriptions: [],
};
jest.mock('@livekit/components-react', () => {
  const { View, Text } = require('react-native');
  return {
    LiveKitRoom: (props: { children?: React.ReactNode }) => {
      mockHintRoomProps(props);
      return <View testID="livekit-room">{props.children}</View>;
    },
    RoomAudioRenderer: () => <Text>room-audio-renderer</Text>,
    useRoomContext: () => mockHintRoom,
    useConnectionState: () => 'connected',
    useLocalParticipant: () => ({
      isMicrophoneEnabled: true,
      localParticipant: {
        publishData: jest.fn().mockResolvedValue(undefined),
        setMicrophoneEnabled: jest.fn(),
      },
    }),
    useVoiceAssistant: () => mockHintAgent,
    useDataChannel: (...args: unknown[]) => {
      mockDataChannel(...args);
      return { message: undefined, send: jest.fn() };
    },
  };
});
jest.mock('@livekit/react-native', () => {
  const { View } = require('react-native');
  return {
    registerGlobals: jest.fn(),
    LiveKitRoom: (props: { children?: React.ReactNode }) => {
      mockHintRoomProps(props);
      return <View testID="livekit-room">{props.children}</View>;
    },
    useLocalParticipant: () => ({
      isMicrophoneEnabled: true,
      localParticipant: {
        publishData: jest.fn().mockResolvedValue(undefined),
        setMicrophoneEnabled: jest.fn(),
      },
    }),
    useVoiceAssistant: () => mockHintAgent,
  };
});

type Level = 'A1' | 'A2' | 'B1' | 'B2';
const LEVELS: Level[] = ['A1', 'A2', 'B1', 'B2'];
type CallComponent = React.ComponentType<{ level?: Level; onEnd?: () => void }>;

/* eslint-disable @typescript-eslint/no-require-imports */
const loadSetting = () => require('../src/features/tutor/hintsSetting');
const loadTranscript = () => require('../src/features/tutor/TutorTranscript');
const loadNative = () => require('../src/features/tutor/VoiceCallLive').default as CallComponent;
const loadWeb = () => require('../src/features/tutor/VoiceCallLive.web').default as CallComponent;
/* eslint-enable @typescript-eslint/no-require-imports */

function unitAt(level: Level, orderIndex: number) {
  return {
    id: `u${orderIndex}`,
    level,
    title: 'U',
    titleEn: 'U',
    theme: null,
    orderIndex,
    skills: [
      {
        id: `s${orderIndex}`,
        title: 'S',
        titleEn: 'S',
        grammarTip: null,
        orderIndex: 0,
        reviewStatus: 'reviewed' as const,
        unlocked: true,
        crownLevel: 0,
        lessons: [],
      },
    ],
  };
}

/** Course data whose deriveLearnerLevel is the given level. */
function coursesAt(level: Level) {
  return [{ id: 'c', language: 'bs', title: 'Bosnian', units: [unitAt(level, LEVELS.indexOf(level))] }];
}

// A key-agnostic way to put a stored choice in the device store.
async function storeChoice(value: boolean | null) {
  mockSecureData.clear();
  if (value === null) return;
  await loadSetting().writeHintsChoice(value);
}

const SESSION = { url: 'wss://lk.example', token: 'tok-123', sessionId: 'sess-1' };

beforeEach(() => {
  mockSecureData.clear();
  mockSecureGate = null;
  mockSecureGet.mockClear();
  mockSecureSet.mockClear();
  mockStartSession.mockReset();
  mockStartSession.mockResolvedValue(SESSION);
  mockHintRoomProps.mockClear();
  mockDataChannel.mockClear();
  mockHintAgent = { state: 'listening', agentTranscriptions: [] };
});

function Wrap({ client, children }: { client: QueryClient; children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

// ---- AC-1 default and choice ---------------------------------------------

describe('A16-AC-1 default and choice', () => {
  const DEFAULTS: [Level, boolean][] = [
    ['A1', true],
    ['A2', false],
    ['B1', false],
    ['B2', false],
  ];

  it.each(DEFAULTS)('A16-AC-1: with no stored choice the setting at %s is %s', async (level, expected) => {
    const { useHintsSetting } = loadSetting();
    const { result } = await renderHook(() => useHintsSetting(level));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.hints).toBe(expected);
  });

  it('A16-AC-1: the level default is on at A1 only', () => {
    const { hintsDefaultForLevel } = loadSetting();
    expect(LEVELS.map((l) => hintsDefaultForLevel(l))).toEqual([true, false, false, false]);
  });

  it.each([
    ['A1', true],
    ['A1', false],
    ['A2', true],
    ['A2', false],
  ] as [Level, boolean][])('A16-AC-1: a stored choice at %s of %s wins', async (level, stored) => {
    await storeChoice(stored);
    const { useHintsSetting } = loadSetting();
    const { result } = await renderHook(() => useHintsSetting(level));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.hints).toBe(stored);
  });

  it.each(['B1', 'B2'] as Level[])('A16-AC-1: at %s the setting is off even with a stored on', async (level) => {
    await storeChoice(true);
    const { useHintsSetting } = loadSetting();
    const { result } = await renderHook(() => useHintsSetting(level));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.hints).toBe(false);
  });

  it('A16-AC-1: the switch applies at A1 and A2 only', async () => {
    const { useHintsSetting } = loadSetting();
    const applies: boolean[] = [];
    for (const level of LEVELS) {
      const { result } = await renderHook(() => useHintsSetting(level));
      await waitFor(() => expect(result.current.ready).toBe(true));
      applies.push(result.current.applies);
    }
    expect(applies).toEqual([true, true, false, false]);
  });

  it('A16-AC-1: is not ready before the store has been read', async () => {
    let release: () => void = () => undefined;
    mockSecureGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { useHintsSetting } = loadSetting();
    const { result } = await renderHook(() => useHintsSetting('A1'));
    expect(result.current.ready).toBe(false);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
  });

  it('A16-AC-1: setting it writes the choice to the store and a new render reads it back', async () => {
    const { useHintsSetting, readHintsChoice } = loadSetting();
    expect(await readHintsChoice()).toBeNull();

    const first = await renderHook(() => useHintsSetting('A1'));
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    expect(first.result.current.hints).toBe(true);
    await act(async () => {
      await first.result.current.setHints(false);
    });
    expect(mockSecureSet).toHaveBeenCalled();
    expect(first.result.current.hints).toBe(false);
    expect(await readHintsChoice()).toBe(false);

    const second = await renderHook(() => useHintsSetting('A1'));
    await waitFor(() => expect(second.result.current.ready).toBe(true));
    expect(second.result.current.hints).toBe(false);
  });

  it('A16-AC-1: writeHintsChoice then readHintsChoice round-trips on and off', async () => {
    const { writeHintsChoice, readHintsChoice } = loadSetting();
    await writeHintsChoice(true);
    expect(await readHintsChoice()).toBe(true);
    await writeHintsChoice(false);
    expect(await readHintsChoice()).toBe(false);
  });
});

// ---- AC-2 profile --------------------------------------------------------

describe('A16-AC-2 profile', () => {
  const { useCourses } = jest.requireMock('@/hooks/useCourses') as { useCourses: jest.Mock };

  async function renderProfile(level: Level) {
    useCourses.mockReturnValue({ isLoading: false, isError: false, data: coursesAt(level) });
    return render(
      <QueryClientProvider client={newClient()}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
  }

  it.each([
    ['A1', true],
    ['A2', false],
  ] as [Level, boolean][])('A16-AC-2: at %s with no choice Profile shows the English hints switch, value %s, and its caption', async (level, value) => {
    await renderProfile(level);
    await screen.findByTestId('english-hints-switch');
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(value));
    expect(screen.getByText('English hints')).toBeTruthy();
    const text = JSON.stringify(screen.getByTestId('english-hints-caption').props.children);
    expect(text).toMatch(/English/);
    expect(text).toMatch(/on screen/);
    expect(text).toMatch(/Bosnian/);
  });

  it('A16-AC-2: at A1 pressing the switch stores off and shows off', async () => {
    await renderProfile('A1');
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(true));
    await fireEvent(screen.getByTestId('english-hints-switch'), 'valueChange', false);
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(false));
    expect(await loadSetting().readHintsChoice()).toBe(false);
  });

  it('A16-AC-2: at A2 with a stored on the switch shows on and pressing it stores off', async () => {
    await storeChoice(true);
    await renderProfile('A2');
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(true));
    await fireEvent(screen.getByTestId('english-hints-switch'), 'valueChange', false);
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(false));
    expect(await loadSetting().readHintsChoice()).toBe(false);
  });

  it.each(['B1', 'B2'] as Level[])('A16-AC-2: at %s Profile shows no switch and no caption', async (level) => {
    await storeChoice(true);
    await renderProfile(level);
    await waitFor(() => expect(screen.getByTestId('logout-button')).toBeTruthy());
    // Let the setting's store read finish before asserting an absence.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.queryByTestId('english-hints-switch')).toBeNull();
    expect(screen.queryByTestId('english-hints-caption')).toBeNull();
    expect(screen.queryByText('English hints')).toBeNull();
  });
});

// ---- AC-3 session --------------------------------------------------------

describe.each([
  ['native call', loadNative],
  ['web call', loadWeb],
] as [string, () => CallComponent][])('A16-AC-3 session, %s', (_name, load) => {
  it.each([
    ['A1', null, true],
    ['A1', false, false],
    ['A2', null, false],
    ['A2', true, true],
    ['B1', true, false],
    ['B2', null, false],
  ] as [Level, boolean | null, boolean][])(
    'A16-AC-3: at %s with stored %s the session request has hints %s, sent once',
    async (level, stored, expected) => {
      await storeChoice(stored);
      const Call = load();
      await render(
        <Wrap client={newClient()}>
          <Call level={level} onEnd={jest.fn()} />
        </Wrap>,
      );
      await waitFor(() => expect(mockStartSession).toHaveBeenCalled());
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(mockStartSession).toHaveBeenCalledTimes(1);
      expect(mockStartSession.mock.calls[0][0]).toMatchObject({ level, hints: expected });
    },
  );

  it('A16-AC-3: asks only after the setting is read', async () => {
    await storeChoice(false);
    let release: () => void = () => undefined;
    mockSecureGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const Call = load();
    await render(
      <Wrap client={newClient()}>
        <Call level="A1" onEnd={jest.fn()} />
      </Wrap>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(mockStartSession).not.toHaveBeenCalled();
    await act(async () => {
      release();
    });
    await waitFor(() => expect(mockStartSession).toHaveBeenCalledTimes(1));
    expect(mockStartSession.mock.calls[0][0]).toMatchObject({ level: 'A1', hints: false });
  });
});

// ---- AC-4 transcript -----------------------------------------------------

describe('A16-AC-4 transcript', () => {
  const lines = [
    { id: 'l1', text: 'Dobar dan!' },
    { id: 'l2', text: 'Kako si danas?' },
  ];

  it('A16-AC-4: shows each hint under its line', async () => {
    const TutorTranscript = loadTranscript().default;
    await render(
      <TutorTranscript
        lines={lines}
        hints={[
          { text: 'Good day!', reply: 'Dobar dan!' },
          { text: 'How are you today?', reply: 'Kako si danas?' },
        ]}
      />,
    );
    expect(screen.getByText('Dobar dan!')).toBeTruthy();
    expect(screen.getByText('Kako si danas?')).toBeTruthy();
    const hints = screen.getAllByTestId('tutor-hint');
    expect(hints).toHaveLength(2);
    expect(within(hints[0]).getByText('Good day!')).toBeTruthy();
    expect(within(hints[1]).getByText('How are you today?')).toBeTruthy();
  });

  it('A16-AC-4: a hint whose reply extends a shorter line goes under that line', () => {
    const { pairHints } = loadTranscript();
    const out = pairHints(
      [{ id: 'l1', text: 'Dobar dan' }],
      [{ text: 'Good day, how are you?', reply: 'Dobar dan, kako si?' }],
    );
    expect(out).toEqual([['Good day, how are you?']]);
  });

  it('A16-AC-4: pairing collapses spaces and trims, and puts the hint under the newest matching line', () => {
    const { pairHints } = loadTranscript();
    const out = pairHints(
      [
        { id: 'l1', text: 'Dobar  dan' },
        { id: 'l2', text: 'Kako si?' },
        { id: 'l3', text: ' Dobar dan ' },
      ],
      [{ text: 'Good day', reply: 'Dobar dan' }],
    );
    expect(out).toEqual([[], [], ['Good day']]);
  });

  it('A16-AC-4: an empty line takes no hint, and a line that is not the start of the reply neither', () => {
    const { pairHints } = loadTranscript();
    const out = pairHints(
      [
        { id: 'l1', text: '   ' },
        { id: 'l2', text: 'Hvala' },
      ],
      [{ text: 'Good day', reply: 'Dobar dan' }],
    );
    expect(out).toEqual([[], []]);
  });

  it('A16-AC-4: a hint that arrives before its line is shown once the line appears', async () => {
    const TutorTranscript = loadTranscript().default;
    const hints = [{ text: 'How are you today?', reply: 'Kako si danas?' }];
    const view = await render(<TutorTranscript lines={[lines[0]]} hints={hints} />);
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
    await view.rerender(<TutorTranscript lines={lines} hints={hints} />);
    const shown = screen.getAllByTestId('tutor-hint');
    expect(shown).toHaveLength(1);
    expect(within(shown[0]).getByText('How are you today?')).toBeTruthy();
  });

  it('A16-AC-4: without hints no tutor-hint element is rendered', async () => {
    const TutorTranscript = loadTranscript().default;
    await render(<TutorTranscript lines={lines} hints={[]} />);
    expect(screen.getByText('Dobar dan!')).toBeTruthy();
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
  });
});

// ---- AC-4 data topic -----------------------------------------------------

type HintMessage = { payload: Uint8Array; topic?: string; from?: unknown };
const encode = (body: unknown) =>
  new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));

function hintListener(): (msg: HintMessage) => void {
  const calls = mockDataChannel.mock.calls.filter(
    (c) => c[0] === 'lk.tutor.hint' && typeof c[1] === 'function',
  );
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][1];
}

describe.each([
  ['native call', loadNative],
  ['web call', loadWeb],
] as [string, () => CallComponent][])('A16-AC-4 data topic, %s', (_name, load) => {
  async function renderCall() {
    const Call = load();
    const client = newClient();
    const tree = () => (
      <Wrap client={client}>
        <Call level="A1" onEnd={jest.fn()} />
      </Wrap>
    );
    const view = await render(tree());
    await waitFor(() => expect(screen.getByTestId('livekit-room')).toBeTruthy());
    return { view, tree };
  }
  const deliver = async (body: unknown) => {
    const listener = hintListener();
    await act(async () => {
      listener({ payload: encode(body), topic: 'lk.tutor.hint' });
    });
  };
  const withLine = () => {
    mockHintAgent = {
      state: 'listening',
      agentTranscriptions: [{ id: 't1', text: 'Dobar dan!' }],
    };
  };

  it('A16-AC-4: a hint on lk.tutor.hint shows under the matching tutor line', async () => {
    mockHintAgent = {
      state: 'listening',
      agentTranscriptions: [
        { id: 't1', text: 'Dobar dan!' },
        { id: 't2', text: 'Kako si danas?' },
      ],
    };
    await renderCall();
    await deliver({ type: 'hint', text: 'Good day!', reply: 'Dobar dan!' });
    const hints = screen.getAllByTestId('tutor-hint');
    expect(hints).toHaveLength(1);
    expect(within(hints[0]).getByText('Good day!')).toBeTruthy();
  });

  it('A16-AC-4: a hint that arrives before its line shows once the line appears', async () => {
    const { view, tree } = await renderCall();
    await deliver({ type: 'hint', text: 'Good day!', reply: 'Dobar dan!' });
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
    withLine();
    await view.rerender(tree());
    const hints = await screen.findAllByTestId('tutor-hint');
    expect(within(hints[0]).getByText('Good day!')).toBeTruthy();
  });

  it('A16-AC-4: a message that is not JSON shows nothing and does not throw', async () => {
    withLine();
    await renderCall();
    await deliver('not json {');
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
    expect(screen.getByText('Dobar dan!')).toBeTruthy();
  });

  it('A16-AC-4: a message of another type shows nothing and does not throw', async () => {
    withLine();
    await renderCall();
    await deliver({ type: 'interrupt', text: 'Good day!', reply: 'Dobar dan!' });
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
    expect(screen.getByText('Dobar dan!')).toBeTruthy();
  });

  it('A16-AC-4: subscribes to lk.tutor.hint and shows no hint without a message', async () => {
    withLine();
    await renderCall();
    expect(mockDataChannel.mock.calls.some((c) => c[0] === 'lk.tutor.hint')).toBe(true);
    expect(screen.queryByTestId('tutor-hint')).toBeNull();
  });
});

// ---- AC-5 tutor tab ------------------------------------------------------

describe('A16-AC-5 tutor tab', () => {
  const loadTab = () => require('../app/(tabs)/tutor').default as React.ComponentType; // eslint-disable-line @typescript-eslint/no-require-imports

  it('A16-AC-5: the tip says English hints appear on screen and can be turned off in Profile', async () => {
    const Tab = loadTab();
    await render(<Tab />);
    expect(screen.getByText(/English hints/)).toBeTruthy();
    expect(screen.getByText(/on screen/)).toBeTruthy();
    expect(screen.getByText(/Profile/)).toBeTruthy();
  });

  it('A16-AC-5: the tip no longer says Ljilja switches to English instead of simplifying', async () => {
    const Tab = loadTab();
    await render(<Tab />);
    expect(screen.queryByText(/instead of switching/)).toBeNull();
  });
});

// ---- review findings (added after the slice review) ----------------------

describe('A16-AC-2 profile, review findings', () => {
  const { useCourses } = jest.requireMock('@/hooks/useCourses') as { useCourses: jest.Mock };

  afterEach(() => {
    useCourses.mockReturnValue({ isLoading: false, isError: false, data: [] });
  });

  it('A16-AC-2: while the courses have no data yet Profile shows no switch and no caption', async () => {
    useCourses.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    await render(
      <QueryClientProvider client={newClient()}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('logout-button')).toBeTruthy());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.queryByTestId('english-hints-switch')).toBeNull();
    expect(screen.queryByTestId('english-hints-caption')).toBeNull();
  });

  it('A16-AC-2: the caption says the hints are short English text and that the tutor always speaks Bosnian', async () => {
    useCourses.mockReturnValue({ isLoading: false, isError: false, data: coursesAt('A1') });
    await render(
      <QueryClientProvider client={newClient()}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
    await screen.findByTestId('english-hints-caption');
    const text = JSON.stringify(screen.getByTestId('english-hints-caption').props.children);
    expect(text).toMatch(/short English/i);
    expect(text).toMatch(/always speaks?\b.*Bosnian/i);
  });
});

describe('A16-AC-5 tutor tab, review findings', () => {
  const loadTab = () => require('../app/(tabs)/tutor').default as React.ComponentType; // eslint-disable-line @typescript-eslint/no-require-imports

  it('A16-AC-5: the tip says short English hints appear when the learner is stuck', async () => {
    const Tab = loadTab();
    await render(<Tab />);
    expect(screen.getByText(/stuck/i)).toBeTruthy();
    expect(screen.getByText(/short English hints?/i)).toBeTruthy();
  });
});

describe('A16-AC-2 profile, second review findings', () => {
  const { useCourses } = jest.requireMock('@/hooks/useCourses') as { useCourses: jest.Mock };

  afterEach(() => {
    useCourses.mockReturnValue({ isLoading: false, isError: false, data: [] });
  });

  it('A16-AC-2: when the courses query has failed Profile shows no switch and no caption', async () => {
    useCourses.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    await render(
      <QueryClientProvider client={newClient()}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('logout-button')).toBeTruthy());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(screen.queryByTestId('english-hints-switch')).toBeNull();
    expect(screen.queryByTestId('english-hints-caption')).toBeNull();
  });

  it('A16-AC-2: at A1 with a stored off the switch never shows on before the stored choice is read', async () => {
    await storeChoice(false);
    let release: () => void = () => undefined;
    mockSecureGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    useCourses.mockReturnValue({ isLoading: false, isError: false, data: coursesAt('A1') });
    await render(
      <QueryClientProvider client={newClient()}>
        <ProfileScreen />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('logout-button')).toBeTruthy());
    // The store read is held back: no switch may show the A1 default (on).
    const held = screen.queryByTestId('english-hints-switch');
    expect(held === null || held.props.value !== true).toBe(true);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(screen.getByTestId('english-hints-switch').props.value).toBe(false));
  });
});
