import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ===========================================================================
// A17 tutor-translate-ui (A17-AC-1 .. A17-AC-4; AC-5 is the existing tests
// and the typecheck).
//
// API the tests fix (the implementer follows it):
//
//   app/src/api/tutor.ts
//     translateTutorLine(text: string): Promise<string>
//       api.post('/tutor/translate', { text }) -> resolves to the answer's `translation`.
//     Reached as tutorApi.translateTutorLine (via '@/api') and also from '@/api/tutor';
//     both are mocked here, so TutorTranscript may import either.
//
//   app/src/features/tutor/TutorTranscript.tsx (default export, props lines/hints as before)
//     one control per line: testID "translate-button" (accessibilityLabel "Translate"),
//       in line order, pressable with fireEvent.press;
//     "Translating…" text under the line while the request is pending;
//     the English as text under the line, in an element with testID "tutor-translation"
//       (under any hint of that line);
//     "Couldn't translate" text under the line after a rejection.
//     No other testID is needed: "under that line" is checked by document order.
// ===========================================================================

const mockPost = jest.fn();
jest.mock('@/api/client', () => ({
  ...jest.requireActual('@/api/client'),
  api: { post: (...a: unknown[]) => mockPost(...a) },
}));

const mockTranslate = jest.fn();
const mockStartSession = jest.fn();
jest.mock('@/api/tutor', () => ({
  ...jest.requireActual('@/api/tutor'),
  translateTutorLine: (...a: unknown[]) => mockTranslate(...a),
  startTutorSession: (...a: unknown[]) => mockStartSession(...a),
}));
jest.mock('@/api', () => ({
  ...jest.requireActual('@/api'),
  tutorApi: {
    startTutorSession: (...a: unknown[]) => mockStartSession(...a),
    translateTutorLine: (...a: unknown[]) => mockTranslate(...a),
  },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const mockRoom = { disconnect: jest.fn() };
let mockAgent: { state: string; agentTranscriptions: { id: string; text: string }[] } = {
  state: 'listening',
  agentTranscriptions: [],
};
jest.mock('@livekit/components-react', () => {
  const { View, Text } = require('react-native');
  return {
    LiveKitRoom: (props: { children?: React.ReactNode }) => <View testID="livekit-room">{props.children}</View>,
    RoomAudioRenderer: () => <Text>room-audio-renderer</Text>,
    useRoomContext: () => mockRoom,
    useConnectionState: () => 'connected',
    useLocalParticipant: () => ({
      isMicrophoneEnabled: true,
      localParticipant: {
        publishData: jest.fn().mockResolvedValue(undefined),
        setMicrophoneEnabled: jest.fn(),
      },
    }),
    useVoiceAssistant: () => mockAgent,
    useDataChannel: () => ({ message: undefined, send: jest.fn() }),
  };
});
jest.mock('@livekit/react-native', () => {
  const { View } = require('react-native');
  return {
    registerGlobals: jest.fn(),
    LiveKitRoom: (props: { children?: React.ReactNode }) => <View testID="livekit-room">{props.children}</View>,
    useLocalParticipant: () => ({
      isMicrophoneEnabled: true,
      localParticipant: {
        publishData: jest.fn().mockResolvedValue(undefined),
        setMicrophoneEnabled: jest.fn(),
      },
    }),
    useVoiceAssistant: () => mockAgent,
  };
});

/* eslint-disable @typescript-eslint/no-require-imports */
const loadClient = () => jest.requireActual('../src/api/tutor');
const loadTranscript = () => require('../src/features/tutor/TutorTranscript').default as React.ComponentType<{
  lines: { id: string; text: string }[];
  hints: { text: string; reply: string }[];
}>;
type CallComponent = React.ComponentType<{ level?: 'A1'; onEnd?: () => void }>;
const loadNative = () => require('../src/features/tutor/VoiceCallLive').default as CallComponent;
const loadWeb = () => require('../src/features/tutor/VoiceCallLive.web').default as CallComponent;
/* eslint-enable @typescript-eslint/no-require-imports */

const SESSION = { url: 'wss://lk.example', token: 'tok-123', sessionId: 'sess-1' };

beforeEach(() => {
  mockPost.mockReset();
  mockTranslate.mockReset();
  mockStartSession.mockReset();
  mockStartSession.mockResolvedValue(SESSION);
  mockAgent = { state: 'listening', agentTranscriptions: [] };
});

type Node = string | { children?: Node[] | null; props?: Record<string, unknown> } | null;

/** The rendered texts in document order, a translation element's text marked "[T]". */
function texts(): string[] {
  const out: string[] = [];
  const walk = (n: Node, inTranslation: boolean) => {
    if (n === null || n === undefined) return;
    if (typeof n === 'string') {
      out.push(inTranslation ? `[T]${n}` : n);
      return;
    }
    const t = inTranslation || n.props?.testID === 'tutor-translation';
    (n.children ?? []).forEach((c) => walk(c, t));
  };
  const tree = screen.toJSON() as unknown as Node | Node[];
  (Array.isArray(tree) ? tree : [tree]).forEach((n) => walk(n, false));
  return out;
}
const idx = (list: string[], s: string, from = 0) => list.findIndex((t, i) => i >= from && t === s);

const L1 = 'Kako se zoveš?';
const L2 = 'Dobar dan!';
const EN = "What's your name?";
const lines = [
  { id: 'l1', text: L1 },
  { id: 'l2', text: L2 },
];

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const press = async (i: number) => {
  const buttons = screen.getAllByTestId('translate-button');
  await fireEvent.press(buttons[i]);
};

// ---- AC-1 client ---------------------------------------------------------

describe('A17-AC-1 client', () => {
  it('A17-AC-1: translateTutorLine posts {text} to /tutor/translate and returns the translation', async () => {
    mockPost.mockResolvedValue({ translation: EN });
    const result = await loadClient().translateTutorLine('Kako se zoveš?');
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][0]).toBe('/tutor/translate');
    expect(mockPost.mock.calls[0][1]).toEqual({ text: 'Kako se zoveš?' });
    expect(result).toBe(EN);
  });
});

// ---- AC-2 translate ------------------------------------------------------

describe('A17-AC-2 translate', () => {
  it('A17-AC-2: each tutor line has a Translate control', async () => {
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    expect(screen.getAllByTestId('translate-button')).toHaveLength(2);
    expect(screen.getAllByLabelText('Translate')).toHaveLength(2);
  });

  it('A17-AC-2: pressing the first control shows Translating…, then the English under that line only', async () => {
    const d = deferred<string>();
    mockTranslate.mockReturnValue(d.promise);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    await press(0);
    expect(mockTranslate).toHaveBeenCalledTimes(1);
    expect(mockTranslate).toHaveBeenCalledWith(L1);
    await waitFor(() => expect(screen.getByText('Translating…')).toBeTruthy());
    let t = texts();
    expect(idx(t, 'Translating…')).toBeGreaterThan(idx(t, L1));
    expect(idx(t, 'Translating…')).toBeLessThan(idx(t, L2));

    await act(async () => {
      d.resolve(EN);
    });
    await waitFor(() => expect(screen.getByText(EN)).toBeTruthy());
    expect(screen.queryByText('Translating…')).toBeNull();
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
    t = texts();
    expect(idx(t, `[T]${EN}`)).toBeGreaterThan(idx(t, L1));
    expect(idx(t, `[T]${EN}`)).toBeLessThan(idx(t, L2));
  });

  it('A17-AC-2: the English goes below the line hint', async () => {
    mockTranslate.mockResolvedValue(EN);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[{ text: 'What is your name?', reply: L1 }]} />);
    await press(0);
    await screen.findByText(EN);
    const t = texts();
    expect(idx(t, `[T]${EN}`)).toBeGreaterThan(idx(t, 'What is your name?'));
    expect(idx(t, `[T]${EN}`)).toBeLessThan(idx(t, L2));
  });

  it('A17-AC-2: pressing the second control translates the second line under it', async () => {
    mockTranslate.mockResolvedValue('Good day!');
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    await press(1);
    await screen.findByText('Good day!');
    expect(mockTranslate).toHaveBeenCalledWith(L2);
    const t = texts();
    expect(idx(t, '[T]Good day!')).toBeGreaterThan(idx(t, L2));
    expect(idx(t, L1)).toBeLessThan(idx(t, L2));
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
  });
});

// ---- AC-2 calls ----------------------------------------------------------

describe.each([
  ['native call', loadNative],
  ['web call', loadWeb],
] as [string, () => CallComponent][])('A17-AC-2 calls, %s', (_name, load) => {
  it('A17-AC-2: each tutor line shows the Translate control and pressing it shows the English', async () => {
    mockAgent = { state: 'listening', agentTranscriptions: lines };
    mockTranslate.mockResolvedValue(EN);
    const Call = load();
    await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Call level="A1" onEnd={jest.fn()} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('livekit-room')).toBeTruthy());
    await waitFor(() => expect(screen.getAllByTestId('translate-button')).toHaveLength(2));
    await press(0);
    await screen.findByText(EN);
    const t = texts();
    expect(idx(t, `[T]${EN}`)).toBeGreaterThan(idx(t, L1));
    expect(idx(t, `[T]${EN}`)).toBeLessThan(idx(t, L2));
  });
});

// ---- AC-3 cache ----------------------------------------------------------

describe('A17-AC-3 cache', () => {
  it('A17-AC-3: pressing again hides the translation and a third press shows it, with one request', async () => {
    mockTranslate.mockResolvedValue(EN);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    await press(0);
    await screen.findByText(EN);
    await press(0);
    await waitFor(() => expect(screen.queryByText(EN)).toBeNull());
    expect(screen.queryByTestId('tutor-translation')).toBeNull();
    await press(0);
    await screen.findByText(EN);
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
    expect(mockTranslate).toHaveBeenCalledTimes(1);
  });

  it('A17-AC-3: a second line with the same text shows the translation with no new request', async () => {
    mockTranslate.mockResolvedValue(EN);
    const TutorTranscript = loadTranscript();
    const same = [
      { id: 'a', text: L1 },
      { id: 'b', text: L2 },
      { id: 'c', text: L1 },
    ];
    await render(<TutorTranscript lines={same} hints={[]} />);
    await press(0);
    await screen.findByText(EN);
    await press(2);
    await waitFor(() => expect(screen.getAllByTestId('tutor-translation')).toHaveLength(2));
    expect(mockTranslate).toHaveBeenCalledTimes(1);
    const t = texts();
    expect(t.lastIndexOf(`[T]${EN}`)).toBeGreaterThan(t.lastIndexOf(L1));
  });

  it('A17-AC-3: a line pressed while its text is being translated makes no second request', async () => {
    const d = deferred<string>();
    mockTranslate.mockReturnValue(d.promise);
    const TutorTranscript = loadTranscript();
    await render(
      <TutorTranscript
        lines={[
          { id: 'a', text: L1 },
          { id: 'c', text: L1 },
        ]}
        hints={[]}
      />,
    );
    await press(0);
    await press(1);
    await act(async () => {
      d.resolve(EN);
    });
    await waitFor(() => expect(screen.getAllByTestId('tutor-translation')).toHaveLength(2));
    expect(mockTranslate).toHaveBeenCalledTimes(1);
  });
});

// ---- AC-4 failure --------------------------------------------------------

describe('A17-AC-4 failure', () => {
  it("A17-AC-4: a rejected request shows Couldn't translate under the line, the rest stays, and a retry can succeed", async () => {
    mockTranslate.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(EN);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[{ text: 'Good day!', reply: L2 }]} />);
    await press(0);
    await screen.findByText("Couldn't translate");
    expect(screen.queryByText('Translating…')).toBeNull();
    expect(screen.getAllByTestId('translate-button')).toHaveLength(2);
    expect(screen.getByText(L1)).toBeTruthy();
    expect(screen.getByText(L2)).toBeTruthy();
    expect(screen.getAllByTestId('tutor-hint')).toHaveLength(1);
    expect(screen.queryByTestId('tutor-translation')).toBeNull();
    const t = texts();
    expect(idx(t, "Couldn't translate")).toBeGreaterThan(idx(t, L1));
    expect(idx(t, "Couldn't translate")).toBeLessThan(idx(t, L2));
    expect(mockTranslate).toHaveBeenCalledTimes(1);

    await press(0);
    await screen.findByText(EN);
    expect(mockTranslate).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Couldn't translate")).toBeNull();
    const u = texts();
    expect(idx(u, `[T]${EN}`)).toBeGreaterThan(idx(u, L1));
    expect(idx(u, `[T]${EN}`)).toBeLessThan(idx(u, L2));
  });

  it("A17-AC-4: a failure on one line leaves another line's translation as it was", async () => {
    mockTranslate.mockResolvedValueOnce(EN).mockRejectedValueOnce(new Error('boom'));
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    await press(0);
    await screen.findByText(EN);
    await press(1);
    await screen.findByText("Couldn't translate");
    expect(screen.getByText(EN)).toBeTruthy();
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
  });
});

// ---- AC-2 / AC-3 grown lines and accessibility ---------------------------

describe('A17 grown lines and accessibility', () => {
  const expanded = (i: number) =>
    (screen.getAllByTestId('translate-button')[i].props.accessibilityState as { expanded?: boolean } | undefined)
      ?.expanded;

  it('A17-AC-2: a grown line keeps its translation of the tapped text, and the control then translates the new text', async () => {
    mockTranslate.mockResolvedValueOnce('How').mockResolvedValueOnce(EN);
    const TutorTranscript = loadTranscript();
    const view = await render(<TutorTranscript lines={[{ id: 'a', text: 'Kako' }]} hints={[]} />);
    await press(0);
    await screen.findByText('How');
    expect(mockTranslate).toHaveBeenCalledTimes(1);

    await view.rerender(<TutorTranscript lines={[{ id: 'a', text: L1 }]} hints={[]} />);
    expect(screen.getByText('How')).toBeTruthy();
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
    expect(mockTranslate).toHaveBeenCalledTimes(1);
    const t = texts();
    expect(idx(t, '[T]How')).toBeGreaterThan(idx(t, L1));

    await press(0);
    await screen.findByText(EN);
    expect(mockTranslate).toHaveBeenCalledTimes(2);
    expect(mockTranslate).toHaveBeenLastCalledWith(L1);
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
  });

  it('A17-AC-2: a line that grows while its request is pending still shows Translating…, then the English of the tapped text', async () => {
    const d = deferred<string>();
    mockTranslate.mockReturnValue(d.promise);
    const TutorTranscript = loadTranscript();
    const view = await render(<TutorTranscript lines={[{ id: 'a', text: 'Kako' }]} hints={[]} />);
    await press(0);
    await waitFor(() => expect(screen.getByText('Translating…')).toBeTruthy());

    await view.rerender(<TutorTranscript lines={[{ id: 'a', text: L1 }]} hints={[]} />);
    expect(screen.getByText('Translating…')).toBeTruthy();

    await act(async () => {
      d.resolve('How');
    });
    await screen.findByText('How');
    expect(screen.queryByText('Translating…')).toBeNull();
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
    const t = texts();
    expect(idx(t, '[T]How')).toBeGreaterThan(idx(t, L1));
    expect(mockTranslate).toHaveBeenCalledTimes(1);
  });

  it('A17-AC-3: a line that grows into an already cached text does not show it until its control is pressed', async () => {
    const d = deferred<string>();
    mockTranslate.mockResolvedValueOnce('Good day').mockReturnValueOnce(d.promise);
    const TutorTranscript = loadTranscript();
    const two = (second: string) => [
      { id: 'a', text: 'Dobar dan' },
      { id: 'b', text: second },
    ];
    const view = await render(<TutorTranscript lines={two('Dobar')} hints={[]} />);
    await press(0);
    await screen.findByText('Good day');
    await press(1);
    expect(mockTranslate).toHaveBeenCalledTimes(2);
    expect(mockTranslate).toHaveBeenLastCalledWith('Dobar');

    await view.rerender(<TutorTranscript lines={two('Dobar dan')} hints={[]} />);
    expect(screen.getAllByTestId('tutor-translation')).toHaveLength(1);
    const t = texts();
    expect(t.lastIndexOf('[T]Good day')).toBeLessThan(t.indexOf('Dobar dan', t.indexOf('Dobar dan') + 1));

    await press(1);
    await waitFor(() => expect(screen.getAllByTestId('tutor-translation')).toHaveLength(2));
    const u = texts();
    expect(u.lastIndexOf('[T]Good day')).toBeGreaterThan(u.lastIndexOf('Dobar dan'));
    expect(mockTranslate).toHaveBeenCalledTimes(2);
  });

  it('A17-AC-2: the Translate control is expanded exactly while its translation or status is shown', async () => {
    mockTranslate.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(EN);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    expect(expanded(0)).toBe(false);
    expect(expanded(1)).toBe(false);

    await press(0);
    await screen.findByText("Couldn't translate");
    expect(expanded(0)).toBe(true);
    expect(expanded(1)).toBe(false);

    await press(0);
    await screen.findByText(EN);
    expect(expanded(0)).toBe(true);

    await press(0);
    await waitFor(() => expect(screen.queryByText(EN)).toBeNull());
    expect(expanded(0)).toBe(false);
    expect(expanded(1)).toBe(false);
  });

  it('A17-AC-2: the control is expanded while the request is pending', async () => {
    const d = deferred<string>();
    mockTranslate.mockReturnValue(d.promise);
    const TutorTranscript = loadTranscript();
    await render(<TutorTranscript lines={lines} hints={[]} />);
    expect(expanded(0)).toBe(false);
    await press(0);
    await waitFor(() => expect(screen.getByText('Translating…')).toBeTruthy());
    expect(expanded(0)).toBe(true);
  });
});
