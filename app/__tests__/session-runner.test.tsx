/**
 * A22 session-runner tests. Slice 1: the lesson mode and the session start
 * from Home (A22-AC-1), and the components' `onAnswer` (A22-AC-5). Later
 * slices append the session-screen cases to this file.
 *
 * Call signatures these tests assume of the new code (nothing else):
 *   - `sessionsApi` is exported from `@/api` with `create({ skillId })`,
 *     `get(id)`, `answer(id, { index, answer })` and `complete(id)`. `create`
 *     resolves with a value that carries the new session's id as `id` or as
 *     `session.id` (the mock gives both).
 *   - `coursesApi.getCourses()` still returns `Course[]` and records the
 *     reply's `lessonMode` in `@/state/lessonModeStore`; the test feeds it
 *     through the real `getCourses`, by mocking the HTTP client's `get`
 *     (`GET /courses` and `GET /progress`).
 *   - An exercise component takes an optional `onAnswer(answer)`.
 */
import React from 'react';
import { Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { render, screen as rntlScreen } from '@testing-library/react-native';
import type { Course } from '@/types/api';

// expo-router's matchers (`expo-router/testing-library` registers them) ship
// without types.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace jest {
    interface Matchers<R> {
      toHavePathname(pathname: string): R;
      toHavePathnameWithParams(pathname: string): R;
    }
  }
}

// --- Mocks: no network, no keys. ---

const mockHttpGet = jest.fn();
jest.mock('@/api/client', () => ({
  ...jest.requireActual('@/api/client'),
  api: { ...jest.requireActual('@/api/client').api, get: (...args: unknown[]) => mockHttpGet(...args) },
}));

const mockSessionCreate = jest.fn();
const mockSessionGet = jest.fn();
const mockSessionAnswer = jest.fn();
const mockSessionComplete = jest.fn();
jest.mock('@/api', () => ({
  ...jest.requireActual('@/api'),
  sessionsApi: {
    create: (...args: unknown[]) => mockSessionCreate(...args),
    get: (...args: unknown[]) => mockSessionGet(...args),
    answer: (...args: unknown[]) => mockSessionAnswer(...args),
    complete: (...args: unknown[]) => mockSessionComplete(...args),
  },
}));

jest.mock('expo-audio', () => ({
  useAudioPlayer: jest.fn(() => ({ seekTo: jest.fn(), play: jest.fn() })),
  useAudioPlayerStatus: jest.fn(() => ({ playing: false })),
}));

jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve(true)),
  hide: jest.fn(),
  setOptions: jest.fn(),
}));

jest.mock('standard-navigation', () => ({
  createStandardNavigator: (NavigatorContent: unknown) => ({
    type: 'standard',
    version: 1,
    NavigatorContent,
  }),
}));

// Speak: RecordExercise is replaced by one button that reports a passing score.
jest.mock('@/features/pronunciation/RecordExercise', () => {
  const { Pressable, Text: RNText } = require('react-native');
  return {
    RecordExercise: ({ onComplete }: { onComplete?: (r: unknown) => void }) => (
      <Pressable testID="score-80" onPress={() => onComplete?.({ score: 80, perWord: [], transcript: '' })}>
        <RNText>report 80</RNText>
      </Pressable>
    ),
  };
});

import { MultipleChoice } from '@/features/lesson/exercises/MultipleChoice';
import { ListenChoose } from '@/features/lesson/exercises/ListenChoose';
import { WordBank } from '@/features/lesson/exercises/WordBank';
import { MatchPairs } from '@/features/lesson/exercises/MatchPairs';
import { Speak } from '@/features/lesson/exercises/Speak';
import type { Exercise } from '@/types/api';

jest.setTimeout(30000);

// --- Fixtures ---

function makeCourse(): Course {
  return {
    id: 'bs-a1-b2',
    language: 'bs',
    title: 'Bosnian A1-B2',
    units: [
      {
        id: 'a1-u1',
        level: 'A1',
        title: 'Jedinica 1',
        titleEn: 'Unit 1',
        theme: null,
        orderIndex: 0,
        skills: [
          {
            id: 'skill-open',
            title: 'Pozdravi',
            titleEn: 'Greetings',
            grammarTip: null,
            orderIndex: 0,
            reviewStatus: 'reviewed',
            unlocked: true,
            crownLevel: 0,
            lessons: [{ id: 'lesson-1', title: 'Lekcija 1', orderIndex: 0 }],
          },
          {
            id: 'skill-locked',
            title: 'Brojevi',
            titleEn: 'Numbers',
            grammarTip: null,
            orderIndex: 1,
            reviewStatus: 'reviewed',
            unlocked: false,
            crownLevel: 0,
            lessons: [{ id: 'lesson-2', title: 'Lekcija 2', orderIndex: 0 }],
          },
        ],
      },
    ],
  };
}

function progressReply(hearts: number) {
  return {
    stats: { userId: 'u1', xp: 0, streak: 0, hearts, heartsUpdatedAt: null, lastActive: null },
    skillProgress: [],
  };
}

/** Feeds the real `getCourses` and `getProgress` through the HTTP client's `get`. */
function serveHome(opts: { lessonMode?: unknown; hearts?: number }) {
  mockHttpGet.mockImplementation(async (path: string) => {
    if (path === '/courses') {
      const reply: Record<string, unknown> = { courses: [makeCourse()] };
      if ('lessonMode' in opts) reply.lessonMode = opts.lessonMode;
      return reply;
    }
    if (path === '/progress') return progressReply(opts.hearts ?? 5);
    throw new Error(`unexpected GET ${path}`);
  });
}

function sessionReply(id: string) {
  return { id, session: { id } };
}

let queryClient: QueryClient;

function HomeWithQueries() {
  const Home = require('../app/(tabs)/home').default;
  return (
    <QueryClientProvider client={queryClient}>
      <Home />
    </QueryClientProvider>
  );
}

function stub(label: string) {
  return function Stub() {
    return <Text>{label}</Text>;
  };
}

// Testing Library 14's `render` is async: the value of `renderRouter` is a
// promise that also carries the router's getters (`getPathname()`, ...) that
// the matchers read. It is kept as `app` and never awaited into a new value
// (awaiting it yields the plain render result, without the getters). So
// `renderHome` returns it inside an object.
// `renderRouter` also switches jest to fake timers; `afterEach` restores them.
async function renderHome() {
  const app = renderRouter(
    {
      '(tabs)/home': HomeWithQueries,
      'session/[id]': stub('Session stub'),
      'lesson/[id]': stub('Lesson stub'),
    },
    { initialUrl: '/home' },
  );
  await app;
  await waitFor(() => expect(screen.getByTestId('skill-node-skill-open')).toBeTruthy());
  expect(app).toHavePathname('/home');
  return { app };
}

beforeEach(() => {
  mockHttpGet.mockReset();
  mockSessionCreate.mockReset();
  mockSessionGet.mockReset();
  mockSessionAnswer.mockReset();
  mockSessionComplete.mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});

afterEach(() => {
  queryClient.clear();
  jest.useRealTimers();
});

// --- A22-AC-1: the lesson mode and the session start ---

describe('A22-AC-1 mode', () => {
  it('A22-AC-1: with lessonMode sessions an unlocked skill posts { skillId } and lands on /session/<id>', async () => {
    serveHome({ lessonMode: 'sessions' });
    mockSessionCreate.mockResolvedValue(sessionReply('sess-1'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    await waitFor(() => expect(app).toHavePathname('/session/sess-1'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(mockSessionCreate).toHaveBeenCalledWith({ skillId: 'skill-open' });
  });

  it.each([
    ['fixed', { lessonMode: 'fixed' }],
    ['no lessonMode', {}],
    ['an unknown lessonMode (adaptive)', { lessonMode: 'adaptive' }],
  ])('A22-AC-1: with %s an unlocked skill lands on its first lesson and posts no session', async (_name, opts) => {
    serveHome(opts);
    mockSessionCreate.mockResolvedValue(sessionReply('sess-x'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    await waitFor(() => expect(app).toHavePathname('/lesson/lesson-1'));
    expect(mockSessionCreate).not.toHaveBeenCalled();
  });

  it('A22-AC-1: a locked skill does nothing, in sessions mode (no post, no navigation)', async () => {
    serveHome({ lessonMode: 'sessions' });
    mockSessionCreate.mockResolvedValue(sessionReply('sess-1'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-locked'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });

    expect(mockSessionCreate).not.toHaveBeenCalled();
    expect(app).toHavePathname('/home');
  });

  it('A22-AC-1: a locked skill does nothing, in fixed mode (no navigation)', async () => {
    serveHome({ lessonMode: 'fixed' });
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-locked'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });

    expect(mockSessionCreate).not.toHaveBeenCalled();
    expect(app).toHavePathname('/home');
  });

  it('A22-AC-1: a second press while the first post is pending posts nothing', async () => {
    serveHome({ lessonMode: 'sessions' });
    let resolveCreate: (v: unknown) => void = () => {};
    mockSessionCreate.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));
    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));
    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(app).toHavePathname('/home');

    await act(async () => {
      resolveCreate(sessionReply('sess-2'));
    });
    await waitFor(() => expect(app).toHavePathname('/session/sess-2'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
  });

  it('A22-AC-1: a skill pressed at 0 hearts starts a session', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 0 });
    mockSessionCreate.mockResolvedValue(sessionReply('sess-3'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    await waitFor(() => expect(app).toHavePathname('/session/sess-3'));
    expect(mockSessionCreate).toHaveBeenCalledWith({ skillId: 'skill-open' });
  });
});

describe('A22-AC-1 start failure', () => {
  it("A22-AC-1: a rejected session post shows \"Couldn't start a session.\", stays on the Learn tab and the skill is pressable again", async () => {
    serveHome({ lessonMode: 'sessions' });
    mockSessionCreate.mockRejectedValueOnce(new Error('boom'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    await waitFor(() => expect(screen.getByText("Couldn't start a session.")).toBeTruthy());
    expect(app).toHavePathname('/home');
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);

    mockSessionCreate.mockResolvedValueOnce(sessionReply('sess-4'));
    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    await waitFor(() => expect(app).toHavePathname('/session/sess-4'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(2);
  });
});

// --- A22-AC-5: onAnswer ---

function exercise(type: Exercise['type'], payload: Exercise['payload'], n = 1): Exercise {
  return {
    id: `sess-1:${n}`,
    lessonId: 'sess-1',
    orderIndex: n,
    type,
    reviewStatus: 'reviewed',
    payload,
  };
}

describe('A22-AC-5 onAnswer', () => {
  it('A22-AC-5: MultipleChoice calls onAnswer once on Check with { choice }', async () => {
    const onAnswer = jest.fn();
    const onComplete = jest.fn();
    const ex = exercise('multiple_choice', {
      prompt: 'Kako se kaže hello?',
      answer: 'zdravo',
      choices: ['zdravo', 'hvala', 'molim'],
    });
    await render(<MultipleChoice exercise={ex} onComplete={onComplete} {...{ onAnswer }} />);

    await fireEvent.press(rntlScreen.getByTestId('choice-hvala'));
    expect(onAnswer).not.toHaveBeenCalled();
    await fireEvent.press(rntlScreen.getByTestId('check-button'));

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ choice: 'hvala' });
    expect(onComplete).not.toHaveBeenCalled();

    await fireEvent.press(rntlScreen.getByTestId('continue-button'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
  });

  it('A22-AC-5: ListenChoose calls onAnswer once on Check with { choice }', async () => {
    const onAnswer = jest.fn();
    const onComplete = jest.fn();
    const ex = exercise('listen_choose', {
      prompt: 'Šta ste čuli?',
      answer: 'zdravo',
      choices: ['zdravo', 'hvala', 'molim'],
      audioUrl: 'PLACEHOLDER://tts/zdravo',
    });
    await render(<ListenChoose exercise={ex} onComplete={onComplete} {...{ onAnswer }} />);

    await fireEvent.press(rntlScreen.getByTestId('choice-zdravo'));
    expect(onAnswer).not.toHaveBeenCalled();
    await fireEvent.press(rntlScreen.getByText('Check'));

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ choice: 'zdravo' });
    expect(onComplete).not.toHaveBeenCalled();

    await fireEvent.press(rntlScreen.getByText('Continue'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('A22-AC-5: WordBank calls onAnswer once on Check with { tiles } in the order built', async () => {
    const onAnswer = jest.fn();
    const onComplete = jest.fn();
    const ex = exercise('word_bank', {
      prompt: "Build: 'I am well'",
      answer: 'Ja sam dobro',
      choices: ['Ja', 'sam', 'dobro'],
    });
    await render(<WordBank exercise={ex} onComplete={onComplete} {...{ onAnswer }} />);

    await fireEvent.press(rntlScreen.getByTestId('bank-Ja-0'));
    await fireEvent.press(rntlScreen.getByTestId('bank-sam-1'));
    await fireEvent.press(rntlScreen.getByTestId('bank-dobro-2'));
    expect(onAnswer).not.toHaveBeenCalled();
    await fireEvent.press(rntlScreen.getByText('Check'));

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ tiles: ['Ja', 'sam', 'dobro'] });
    expect(onComplete).not.toHaveBeenCalled();

    await fireEvent.press(rntlScreen.getByText('Continue'));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });

  it('A22-AC-5: MatchPairs calls onAnswer once on Continue, before onComplete, with its attempts in the order tried', async () => {
    const calls: string[] = [];
    const onAnswer = jest.fn(() => {
      calls.push('answer');
    });
    const onComplete = jest.fn(() => {
      calls.push('complete');
    });
    const ex = exercise('match_pairs', {
      prompt: 'Match the words',
      pairs: [
        { bs: 'jedan', en: 'one' },
        { bs: 'dva', en: 'two' },
      ],
    });
    await render(<MatchPairs exercise={ex} onComplete={onComplete} {...{ onAnswer }} />);

    // A wrong attempt first: pair 0's Bosnian with pair 1's English.
    await fireEvent.press(rntlScreen.getByTestId('match-bs-0'));
    await fireEvent.press(rntlScreen.getByTestId('match-en-1'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await fireEvent.press(rntlScreen.getByTestId('match-bs-0'));
    await fireEvent.press(rntlScreen.getByTestId('match-en-0'));
    await fireEvent.press(rntlScreen.getByTestId('match-en-1'));
    await fireEvent.press(rntlScreen.getByTestId('match-bs-1'));

    expect(rntlScreen.getByText('Sve tačno! All matched.')).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();

    await fireEvent.press(rntlScreen.getByTestId('continue-button'));

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      attempts: [
        { bs: 'jedan', en: 'two' },
        { bs: 'jedan', en: 'one' },
        { bs: 'dva', en: 'two' },
      ],
    });
    expect(onComplete).toHaveBeenCalledWith({ correct: false });
    expect(calls).toEqual(['answer', 'complete']);
  });

  it('A22-AC-5: Speak calls onAnswer once with {} on Continue, before onComplete', async () => {
    const calls: string[] = [];
    const onAnswer = jest.fn(() => {
      calls.push('answer');
    });
    const onComplete = jest.fn(() => {
      calls.push('complete');
    });
    const ex = exercise('speak', { prompt: 'Recite', targetPhrase: 'Dobar dan' });
    await render(<Speak exercise={ex} onComplete={onComplete} {...{ onAnswer }} />);

    await fireEvent.press(rntlScreen.getByTestId('score-80'));
    expect(onAnswer).not.toHaveBeenCalled();
    await fireEvent.press(rntlScreen.getByTestId('continue-button'));

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({});
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
    expect(calls).toEqual(['answer', 'complete']);
  });

  it('A22-AC-5: a component without the prop behaves as before', async () => {
    const onComplete = jest.fn();
    const ex = exercise('multiple_choice', {
      prompt: 'Kako se kaže hello?',
      answer: 'zdravo',
      choices: ['zdravo', 'hvala'],
    });
    await render(<MultipleChoice exercise={ex} onComplete={onComplete} />);

    await fireEvent.press(rntlScreen.getByTestId('choice-zdravo'));
    await fireEvent.press(rntlScreen.getByTestId('check-button'));
    await fireEvent.press(rntlScreen.getByTestId('continue-button'));

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ correct: true });
  });
});

// --- A22-AC-1: a missing or unknown lessonMode after a stored `sessions` ---

describe('A22-AC-1 mode after a stored sessions', () => {
  it.each([
    ['no lessonMode', {}],
    ['an unknown lessonMode (adaptive)', { lessonMode: 'adaptive' }],
  ])(
    'A22-AC-1: after a courses reply with sessions, a later reply with %s opens the first lesson and posts no session',
    async (_name, later) => {
      // A reply with `sessions` is recorded first, through the real getCourses.
      serveHome({ lessonMode: 'sessions' });
      const { coursesApi } = require('@/api') as typeof import('@/api');
      await coursesApi.getCourses();

      serveHome(later);
      mockSessionCreate.mockResolvedValue(sessionReply('sess-stale'));
      const { app } = await renderHome();

      await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

      await waitFor(() => expect(app).toHavePathname('/lesson/lesson-1'));
      expect(mockSessionCreate).not.toHaveBeenCalled();
    },
  );
});

// =====================================================================
// Slice 2: the session screen (A22-AC-2, A22-AC-3, A22-AC-4).
//
// The route `app/app/session/[id].tsx` is loaded lazily at render, so each
// case fails on its own while the screen does not exist. Besides the texts
// of the lesson runner ("Out of hearts", "Not quite there", "Try Again",
// "Back to Home", "Couldn't load this session." / "Go back", the ✕ close
// button, the hearts bar's accessibility label, `choice-*` / `check-button` /
// `continue-button` of the exercise components), these cases rely on texts
// the spec states for the session screen only.
// =====================================================================

type SessionFixture = import('@/types/api').Session;
type SessionExerciseFixture = import('@/types/api').SessionExercise;

function sessionExercise(index: number, type: Exercise['type'], payload: Exercise['payload']): SessionExerciseFixture {
  return { id: `se-${index}`, index, type, payload, itemIds: [] };
}

function mcSessionExercise(n: number): SessionExerciseFixture {
  return sessionExercise(n - 1, 'multiple_choice', {
    prompt: `Prompt ${n}`,
    answer: 'tacno',
    choices: ['tacno', 'netacno'],
  });
}

function makeSession(id: string, over: Partial<SessionFixture> = {}, mcCount = 2): SessionFixture {
  return {
    id,
    kind: 'skill',
    skillId: 'skill-open',
    reviewStatus: 'reviewed',
    exercises: Array.from({ length: mcCount }, (_, i) => mcSessionExercise(i + 1)),
    answers: [],
    completedAt: null,
    ...over,
  };
}

function serveSessions(...sessions: SessionFixture[]) {
  mockSessionGet.mockImplementation(async (id: string) => {
    const found = sessions.find((s) => s.id === id);
    if (!found) throw new Error(`no session ${id}`);
    return found;
  });
}

function completeReply(over: Record<string, unknown> = {}) {
  return {
    stats: progressReply(3).stats,
    passed: true,
    correct: 2,
    wrong: 0,
    total: 2,
    skillComplete: false,
    crownLevel: 0,
    unlockedSkillIds: [],
    ...over,
  };
}

/** The server's verdict by index (default: right). */
function serveVerdicts(verdicts: Record<number, boolean> = {}) {
  mockSessionAnswer.mockImplementation(async (_id: string, body: { index: number }) => ({
    correct: verdicts[body.index] ?? true,
    expected: 'tacno',
  }));
}

function SessionWithQueries() {
  const Screen = require('../app/session/[id]').default;
  return (
    <QueryClientProvider client={queryClient}>
      <Screen />
    </QueryClientProvider>
  );
}

async function openSession(id: string, opts: { fromHome?: boolean } = {}) {
  const app = renderRouter(
    {
      '(tabs)/home': HomeWithQueries,
      'session/[id]': SessionWithQueries,
      'lesson/[id]': stub('Lesson stub'),
    },
    { initialUrl: opts.fromHome ? '/home' : `/session/${id}` },
  );
  await app;
  if (opts.fromHome) {
    await waitFor(() => expect(screen.getByTestId('skill-node-skill-open')).toBeTruthy());
    const { router } = require('expo-router') as typeof import('expo-router');
    await act(async () => {
      router.push(`/session/${id}` as never);
    });
  }
  return { app };
}

async function settle(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function answerMc(right: boolean) {
  await fireEvent.press(screen.getByTestId(right ? 'choice-tacno' : 'choice-netacno'));
  await fireEvent.press(screen.getByTestId('check-button'));
  await fireEvent.press(screen.getByTestId('continue-button'));
}

function heartsLabel(n: number) {
  return `${n} of 5 hearts remaining`;
}

function completeCalls() {
  return mockSessionComplete.mock.calls.length;
}

describe('A22-AC-2 load', () => {
  it("A22-AC-2: a rejected get shows \"Couldn't load this session.\" and a Go back button that goes back", async () => {
    serveHome({ lessonMode: 'sessions' });
    mockSessionGet.mockRejectedValue(new Error('boom'));
    const { app } = await openSession('sess-1', { fromHome: true });

    await waitFor(() => expect(screen.getByText("Couldn't load this session.")).toBeTruthy());
    expect(app).toHavePathname('/session/sess-1');
    await fireEvent.press(screen.getByText('Go back'));

    await waitFor(() => expect(app).toHavePathname('/home'));
  });

  it('A22-AC-2: a session with completedAt shows "This session is finished." and Back to Home, and posts nothing', async () => {
    serveHome({ lessonMode: 'sessions' });
    serveSessions(makeSession('sess-1', { completedAt: '2026-01-01T00:00:00Z', answers: [{ index: 0, correct: true }] }));
    const { app } = await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('This session is finished.')).toBeTruthy());
    await fireEvent.press(screen.getByText('Back to Home'));

    await waitFor(() => expect(app).toHavePathname('/home'));
    expect(mockSessionAnswer).not.toHaveBeenCalled();
    expect(mockSessionComplete).not.toHaveBeenCalled();
  });
});

describe('A22-AC-2 runs', () => {
  it('A22-AC-2: the first exercise shows, its raw answer posts with its index, and the next exercise follows remounted', async () => {
    serveHome({ lessonMode: 'sessions' });
    serveSessions(makeSession('sess-1'));
    serveVerdicts({ 0: false });
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(screen.queryByText('Prompt 2')).toBeNull();

    await fireEvent.press(screen.getByTestId('choice-netacno'));
    await fireEvent.press(screen.getByTestId('check-button'));
    await waitFor(() => expect(mockSessionAnswer).toHaveBeenCalledTimes(1));
    expect(mockSessionAnswer).toHaveBeenCalledWith('sess-1', { index: 0, answer: { choice: 'netacno' } });
    await fireEvent.press(screen.getByTestId('continue-button'));

    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.queryByText('Prompt 1')).toBeNull();
    // Remounted: no selection, no checked state carried over.
    expect(screen.getByTestId('check-button')).toBeTruthy();
    expect(screen.queryByTestId('continue-button')).toBeNull();
    expect(screen.queryByText('Not quite. Correct answer: tacno')).toBeNull();
  });

  it('A22-AC-2: a speak exercise gets the exercise id <sessionId>:<index> and posts {} on Continue', async () => {
    serveHome({ lessonMode: 'sessions' });
    serveSessions(
      makeSession('sess-1', {
        exercises: [
          mcSessionExercise(1),
          sessionExercise(1, 'speak', { prompt: 'Say it', targetPhrase: 'Dobar dan' }),
        ],
      }),
    );
    serveVerdicts();
    const recorder = require('@/features/pronunciation/RecordExercise') as {
      RecordExercise: (props: Record<string, unknown>) => unknown;
    };
    const spy = jest.spyOn(recorder, 'RecordExercise');
    try {
      await openSession('sess-1');
      await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
      await answerMc(true);

      await waitFor(() => expect(screen.getByTestId('score-80')).toBeTruthy());
      const ids = spy.mock.calls.map((c) => (c[0] as { exerciseId?: string }).exerciseId);
      expect(ids).toContain('sess-1:1');
      expect(ids).not.toContain('sess-1:0');

      await fireEvent.press(screen.getByTestId('score-80'));
      await fireEvent.press(screen.getByTestId('continue-button'));
      await waitFor(() => expect(mockSessionAnswer).toHaveBeenCalledTimes(2));
      expect(mockSessionAnswer).toHaveBeenLastCalledWith('sess-1', { index: 1, answer: {} });
    } finally {
      spy.mockRestore();
    }
  });

  it('A22-AC-2: the "unreviewed content" tag shows for an unreviewed session', async () => {
    serveHome({ lessonMode: 'sessions' });
    serveSessions(makeSession('sess-u', { reviewStatus: 'unreviewed' }));

    await openSession('sess-u');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(screen.getByText('unreviewed content')).toBeTruthy();
  });

  it('A22-AC-2: no "unreviewed content" tag for a reviewed session', async () => {
    serveHome({ lessonMode: 'sessions' });
    serveSessions(makeSession('sess-r'));

    await openSession('sess-r');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(screen.queryByText('unreviewed content')).toBeNull();
  });
});

describe('A22-AC-2 the server verdict counts', () => {
  it('A22-AC-2: a choice the component calls right but the server answers false costs a heart', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    serveVerdicts({ 0: false });
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy());

    await answerMc(true);

    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(4))).toBeTruthy();
  });

  it('A22-AC-2: a choice the component calls wrong but the server answers true costs no heart', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    serveVerdicts({ 0: true });
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy());

    await answerMc(false);

    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy();
  });
});

describe('A22-AC-2 and A22-AC-4 a failed or slow post', () => {
  it("A22-AC-2: a rejected answer post counts the component's own result and the run continues", async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    mockSessionAnswer.mockRejectedValue(new Error('offline'));
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy());

    await answerMc(false);
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(4))).toBeTruthy();

    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 3')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(4))).toBeTruthy();
  });

  it("A22-AC-2: a post that hangs keeps Continue busy, then counts the component's result after 10 s; its late reply changes nothing", async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    let resolveLate: (v: unknown) => void = () => {};
    mockSessionAnswer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    );
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy());

    await answerMc(false);
    await settle(9000);

    expect(screen.getByText('Prompt 1')).toBeTruthy();
    expect(screen.getByTestId('continue-button').props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy();

    await settle(1500);

    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(4))).toBeTruthy();

    await act(async () => {
      resolveLate({ correct: true, expected: 'tacno' });
    });
    await settle(50);
    expect(screen.getByText('Prompt 2')).toBeTruthy();
    expect(screen.getByLabelText(heartsLabel(4))).toBeTruthy();
  });

  it('A22-AC-4: at the end the failed answer and the slow one are re-posted once each, before complete', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    mockSessionComplete.mockResolvedValue(completeReply({ passed: true, total: 3, correct: 3 }));
    const seen: Record<number, number> = {};
    let resolveSlow: (v: unknown) => void = () => {};
    mockSessionAnswer.mockImplementation((_id: string, body: { index: number }) => {
      seen[body.index] = (seen[body.index] ?? 0) + 1;
      const first = seen[body.index] === 1;
      if (body.index === 0 && first) return Promise.reject(new Error('offline'));
      if (body.index === 1 && first) {
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.resolve({ correct: true, expected: 'tacno' });
    });
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy());

    await answerMc(true); // index 0: the post fails
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    await answerMc(true); // index 1: the post hangs
    await settle(10_500);
    await waitFor(() => expect(screen.getByText('Prompt 3')).toBeTruthy());
    await act(async () => {
      resolveSlow({ correct: true, expected: 'tacno' }); // the reply comes after 10 s
    });
    await answerMc(true); // index 2

    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());
    const indexes = mockSessionAnswer.mock.calls.map((c) => (c[1] as { index: number }).index);
    expect(indexes.slice(0, 3)).toEqual([0, 1, 2]);
    expect(indexes.slice(3).sort()).toEqual([0, 1]);
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    const lastAnswerOrder = Math.max(...mockSessionAnswer.mock.invocationCallOrder);
    expect(mockSessionComplete.mock.invocationCallOrder[0]).toBeGreaterThan(lastAnswerOrder);
  });
});

describe('A22-AC-3 and A22-AC-4 hearts', () => {
  it("A22-AC-3: a session with two recorded wrong answers starts with the progress's hearts minus two", async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(
      makeSession('sess-1', { answers: [{ index: 0, correct: false }, { index: 1, correct: false }] }, 4),
    );
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 3')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(3))).toBeTruthy();
  });

  it('A22-AC-4: reaching 0 hearts shows "Out of hearts" and posts complete once', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 2 });
    serveSessions(makeSession('sess-1', {}, 3));
    serveVerdicts({ 0: false, 1: false });
    mockSessionComplete.mockResolvedValue(
      completeReply({ passed: false, correct: 0, wrong: 2, total: 3, stats: progressReply(0).stats }),
    );
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByLabelText(heartsLabel(2))).toBeTruthy());

    await answerMc(false);
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(completeCalls()).toBe(0);
    await answerMc(false);

    await waitFor(() => expect(screen.getByText('Out of hearts')).toBeTruthy());
    await settle(50);
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    expect(mockSessionComplete).toHaveBeenCalledWith('sess-1');
  });

  it('A22-AC-4: a session opened at 0 hearts with no answer shows "Out of hearts" and posts no complete', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 0 });
    serveSessions(makeSession('sess-1', {}, 3));
    mockSessionComplete.mockResolvedValue(completeReply());
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Out of hearts')).toBeTruthy());
    await settle(100);
    expect(mockSessionComplete).not.toHaveBeenCalled();
    expect(mockSessionAnswer).not.toHaveBeenCalled();
  });

  it('A22-AC-4: a session opened at 0 hearts after answers were recorded posts complete once', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 2 });
    serveSessions(
      makeSession('sess-1', { answers: [{ index: 0, correct: false }, { index: 1, correct: false }] }, 3),
    );
    mockSessionComplete.mockResolvedValue(completeReply({ passed: false, stats: progressReply(0).stats }));
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Out of hearts')).toBeTruthy());
    await settle(100);
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
  });
});

describe('A22-AC-3 resume', () => {
  it('A22-AC-3: a session with one of three answered opens at the second exercise', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', { answers: [{ index: 0, correct: true }] }, 3));
    serveVerdicts();
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.queryByText('Prompt 1')).toBeNull();
    expect(screen.getByLabelText(heartsLabel(5))).toBeTruthy();

    await fireEvent.press(screen.getByTestId('choice-tacno'));
    await fireEvent.press(screen.getByTestId('check-button'));
    await waitFor(() => expect(mockSessionAnswer).toHaveBeenCalledWith('sess-1', { index: 1, answer: { choice: 'tacno' } }));
  });

  it('A22-AC-3: a session with every exercise answered and no completedAt goes straight to completion', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(
      makeSession('sess-1', { answers: [{ index: 0, correct: true }, { index: 1, correct: true }] }, 2),
    );
    mockSessionComplete.mockResolvedValue(completeReply());
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    expect(mockSessionComplete).toHaveBeenCalledWith('sess-1');
    expect(mockSessionAnswer).not.toHaveBeenCalled();
    expect(screen.queryByText('Prompt 1')).toBeNull();
  });
});

describe('A22-AC-4 the end', () => {
  it('A22-AC-4: the last answer posts complete once and shows Session complete!, Crown level 1 and Unlocked: <titleEn>', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts();
    mockSessionComplete.mockResolvedValue(
      completeReply({ passed: true, crownLevel: 1, unlockedSkillIds: ['skill-locked'], total: 1, correct: 1 }),
    );
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());

    await answerMc(true);

    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());
    expect(screen.getByText('Crown level 1')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Unlocked: Numbers')).toBeTruthy());
    await settle(100);
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    expect(mockSessionComplete).toHaveBeenCalledWith('sess-1');
  });

  it('A22-AC-4: a reply that did not pass shows "Not quite there" and no crown level', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts({ 0: false });
    mockSessionComplete.mockResolvedValue(
      completeReply({ passed: false, crownLevel: 0, correct: 0, wrong: 1, total: 1 }),
    );
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());

    await answerMc(false);

    await waitFor(() => expect(screen.getByText('Not quite there')).toBeTruthy());
    expect(screen.queryByText('Session complete!')).toBeNull();
    expect(screen.queryByText(/Crown level/)).toBeNull();
  });

  it('A22-AC-4: a rejected complete shows "Couldn\'t save your progress." and Try again posts it again', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts();
    mockSessionComplete.mockRejectedValueOnce(new Error('offline'));
    mockSessionComplete.mockResolvedValue(completeReply({ passed: true, total: 1, correct: 1 }));
    await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());

    await answerMc(true);

    await waitFor(() => expect(screen.getByText("Couldn't save your progress.")).toBeTruthy());
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Try again'));

    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());
    expect(mockSessionComplete).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Couldn't save your progress.")).toBeNull();
  });

  it('A22-AC-4: Try Again on the summary creates a new session of the same skill and replaces the route', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', { skillId: 'skill-open' }, 1), makeSession('sess-new', { skillId: 'skill-open' }, 1));
    serveVerdicts({ 0: false });
    mockSessionComplete.mockResolvedValue(completeReply({ passed: false, total: 1, correct: 0, wrong: 1 }));
    mockSessionCreate.mockResolvedValue(makeSession('sess-new', { skillId: 'skill-open' }, 1));
    const { app } = await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(false);
    await waitFor(() => expect(screen.getByText('Not quite there')).toBeTruthy());

    await fireEvent.press(screen.getByText('Try Again'));

    await waitFor(() => expect(app).toHavePathname('/session/sess-new'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(mockSessionCreate).toHaveBeenCalledWith({ skillId: 'skill-open' });
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
  });

  it('A22-AC-4: Back to Home on the summary replaces the route with the Learn tab', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts();
    mockSessionComplete.mockResolvedValue(completeReply({ total: 1, correct: 1 }));
    const { app } = await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());

    await fireEvent.press(screen.getByText('Back to Home'));

    await waitFor(() => expect(app).toHavePathname('/home'));
  });

  it('A22-AC-4: progress and courses are refetched after the session completes', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts();
    mockSessionComplete.mockResolvedValue(completeReply({ total: 1, correct: 1 }));
    const count = (path: string) => mockHttpGet.mock.calls.filter((c) => c[0] === path).length;
    await openSession('sess-1', { fromHome: true });
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    const progressBefore = count('/progress');
    const coursesBefore = count('/courses');

    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());

    await waitFor(() => expect(count('/progress')).toBeGreaterThan(progressBefore));
    await waitFor(() => expect(count('/courses')).toBeGreaterThan(coursesBefore));
  });
});

describe('A22-AC-2 slots', () => {
  it('A22-AC-2: in three exercises where the second has no audio, the first and third get slots 0 and 1', async () => {
    const female = 'https://example.test/audio/f.mp3';
    const male = 'https://example.test/audio/m.mp3';
    const audio = [
      { voice: 'bs-BA-VesnaNeural', url: female },
      { voice: 'bs-BA-GoranNeural', url: male },
    ];
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(
      makeSession(
        'sess-1',
        {
          exercises: [
            sessionExercise(0, 'speak', { prompt: 'One', targetPhrase: 'Jedan', audio }),
            sessionExercise(1, 'speak', { prompt: 'Two', targetPhrase: 'Dva' }),
            sessionExercise(2, 'speak', { prompt: 'Three', targetPhrase: 'Tri', audio }),
          ],
        },
        0,
      ),
    );
    serveVerdicts();
    const recorder = require('@/features/pronunciation/RecordExercise') as {
      RecordExercise: (props: Record<string, unknown>) => unknown;
    };
    const spy = jest.spyOn(recorder, 'RecordExercise');
    try {
      await openSession('sess-1');
      for (let i = 0; i < 3; i++) {
        await waitFor(() => expect(screen.getByTestId('score-80')).toBeTruthy());
        await waitFor(() =>
          expect(spy.mock.calls.some((c) => (c[0] as { exerciseId?: string }).exerciseId === `sess-1:${i}`)).toBe(true),
        );
        await fireEvent.press(screen.getByTestId('score-80'));
        await fireEvent.press(screen.getByTestId('continue-button'));
      }
      const urlOf = (id: string) => {
        const calls = spy.mock.calls.filter((c) => (c[0] as { exerciseId?: string }).exerciseId === id);
        return (calls[calls.length - 1][0] as { audioUrl?: string }).audioUrl;
      };
      expect(urlOf('sess-1:0')).toBe(female); // slot 0: female
      expect(urlOf('sess-1:2')).toBe(male); // slot 1: male
    } finally {
      spy.mockRestore();
    }
  });
});

describe('A22-AC-2 exit', () => {
  it('A22-AC-2: ✕ goes back to the screen it was pushed from', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1'));
    const { app } = await openSession('sess-1', { fromHome: true });
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(app).toHavePathname('/session/sess-1');

    await fireEvent.press(screen.getByText('✕'));

    await waitFor(() => expect(app).toHavePathname('/home'));
  });

  it('A22-AC-2: ✕ with no history lands on the Learn tab', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1'));
    const { app } = await openSession('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(app).toHavePathname('/session/sess-1');

    await fireEvent.press(screen.getByText('✕'));

    await waitFor(() => expect(app).toHavePathname('/home'));
  });
});

// --- Slice 2 hardening: resume after a gap, fresh reopen, back and replace. ---

/** Starts at `/other`, then pushes the session on top of it. */
async function openSessionOverOther(id: string) {
  const app = renderRouter(
    {
      '(tabs)/home': HomeWithQueries,
      'session/[id]': SessionWithQueries,
      'lesson/[id]': stub('Lesson stub'),
      other: stub('Other stub'),
    },
    { initialUrl: '/other' },
  );
  await app;
  await waitFor(() => expect(screen.getByText('Other stub')).toBeTruthy());
  const { router } = require('expo-router') as typeof import('expo-router');
  await act(async () => {
    router.push(`/session/${id}` as never);
  });
  return { app, router };
}

describe('A22-AC-3 resume after a gap', () => {
  it('A22-AC-3: answers recorded only for index 1 of three open at the first exercise and post index 0', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', { answers: [{ index: 1, correct: true }] }, 3));
    serveVerdicts();
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(screen.queryByText('Prompt 2')).toBeNull();

    await fireEvent.press(screen.getByTestId('choice-tacno'));
    await fireEvent.press(screen.getByTestId('check-button'));
    await waitFor(() =>
      expect(mockSessionAnswer).toHaveBeenCalledWith('sess-1', { index: 0, answer: { choice: 'tacno' } }),
    );
  });
});

describe('A22-AC-3 reopen reads the session fresh', () => {
  async function reopenFlow(advanceBetween: boolean) {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    serveVerdicts();
    const { app } = await openSession('sess-1', { fromHome: true });
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());

    await fireEvent.press(screen.getByText('✕'));
    await waitFor(() => expect(app).toHavePathname('/home'));
    if (advanceBetween) await settle(1000);

    serveSessions(makeSession('sess-1', { answers: [{ index: 0, correct: true }] }, 3));
    const { router } = require('expo-router') as typeof import('expo-router');
    await act(async () => {
      router.push('/session/sess-1' as never);
    });
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.queryByText('Prompt 1')).toBeNull();
  }

  it('A22-AC-3: a session closed and reopened at once resumes at the second exercise', async () => {
    await reopenFlow(false);
  });

  it('A22-AC-3: a session closed, left a while and reopened resumes at the second exercise', async () => {
    await reopenFlow(true);
  });
});

describe('A22-AC-2 the exits really go back', () => {
  it('A22-AC-2: ✕ lands on the screen below the session, not on Learn', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1'));
    const { app } = await openSessionOverOther('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());

    await fireEvent.press(screen.getByText('✕'));

    await waitFor(() => expect(app).toHavePathname('/other'));
  });

  it('A22-AC-2: Go back after a rejected get lands on the screen below the session, not on Learn', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    mockSessionGet.mockRejectedValue(new Error('boom'));
    const { app } = await openSessionOverOther('sess-1');
    await waitFor(() => expect(screen.getByText("Couldn't load this session.")).toBeTruthy());

    await fireEvent.press(screen.getByText('Go back'));

    await waitFor(() => expect(app).toHavePathname('/other'));
  });
});

describe('A22-AC-4 the summary buttons replace the route', () => {
  it('A22-AC-4: after Try Again, going back lands on the screen below, not on the old session', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', { skillId: 'skill-open' }, 1), makeSession('sess-new', { skillId: 'skill-open' }, 1));
    serveVerdicts({ 0: false });
    mockSessionComplete.mockResolvedValue(completeReply({ passed: false, total: 1, correct: 0, wrong: 1 }));
    mockSessionCreate.mockResolvedValue(makeSession('sess-new', { skillId: 'skill-open' }, 1));
    const { app, router } = await openSessionOverOther('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(false);
    await waitFor(() => expect(screen.getByText('Not quite there')).toBeTruthy());

    await fireEvent.press(screen.getByText('Try Again'));
    await waitFor(() => expect(app).toHavePathname('/session/sess-new'));
    await act(async () => {
      router.back();
    });

    await waitFor(() => expect(app).toHavePathname('/other'));
  });

  it('A22-AC-4: after Back to Home, going back lands on the screen below, not on the finished session', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 1));
    serveVerdicts();
    mockSessionComplete.mockResolvedValue(completeReply({ total: 1, correct: 1 }));
    const { app, router } = await openSessionOverOther('sess-1');
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());

    await fireEvent.press(screen.getByText('Back to Home'));
    await waitFor(() => expect(app).toHavePathname('/home'));
    await act(async () => {
      router.back();
    });

    await waitFor(() => expect(app).toHavePathname('/other'));
  });
});

describe('A22-AC-3 reopen with the app staleTime', () => {
  it("A22-AC-3: with the app's 30 s staleTime, a session closed and reopened at once resumes at the second exercise", async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(makeSession('sess-1', {}, 3));
    serveVerdicts();
    const { app } = await openSession('sess-1', { fromHome: true });
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());

    await fireEvent.press(screen.getByText('✕'));
    await waitFor(() => expect(app).toHavePathname('/home'));

    serveSessions(makeSession('sess-1', { answers: [{ index: 0, correct: true }] }, 3));
    const { router } = require('expo-router') as typeof import('expo-router');
    await act(async () => {
      router.push('/session/sess-1' as never);
    });
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    expect(screen.queryByText('Prompt 1')).toBeNull();
  });
});

describe('A22-AC-2 the Exercise each component receives', () => {
  it('A22-AC-2: each exercise reaches its component as an Exercise with the session\'s id, index and review status', async () => {
    serveHome({ lessonMode: 'sessions' });
    const session = makeSession('sess-ex', { reviewStatus: 'unreviewed' });
    serveSessions(session);
    const mc = require('@/features/lesson/exercises/MultipleChoice') as {
      MultipleChoice: (props: Record<string, unknown>) => unknown;
    };
    const spy = jest.spyOn(mc, 'MultipleChoice');
    try {
      await openSession('sess-ex');
      await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
      expect(spy).toHaveBeenCalled();
      expect(spy.mock.calls[0][0].exercise).toMatchObject({
        id: 'sess-ex:0',
        lessonId: 'sess-ex',
        orderIndex: 0,
        type: session.exercises[0].type,
        reviewStatus: 'unreviewed',
        payload: session.exercises[0].payload,
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('A22-AC-3 resume skips the recorded exercises', () => {
  it('A22-AC-3: after a gap, answering the first exercise skips the recorded one', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 2 });
    serveSessions(makeSession('sess-1', { answers: [{ index: 1, correct: false }] }, 3));
    serveVerdicts();
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    expect(screen.getByLabelText(heartsLabel(1))).toBeTruthy();

    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 3')).toBeTruthy());
    expect(screen.queryByText('Prompt 2')).toBeNull();
    expect(screen.getByLabelText(heartsLabel(1))).toBeTruthy();
    const indexes = mockSessionAnswer.mock.calls.map((c) => (c[1] as { index: number }).index);
    expect(indexes).not.toContain(1);
  });
});

describe('A22-AC-2 the slot counts every audio field', () => {
  it('A22-AC-2: the slot counts exercises with audioUrl or wordAudio, not only audio', async () => {
    const voiceAudio = [{ voice: 'bs-BA-VesnaNeural', url: 'https://example.test/audio/f.mp3' }];
    const base = { prompt: 'P', answer: 'tacno', choices: ['tacno', 'netacno'] };
    serveHome({ lessonMode: 'sessions', hearts: 5 });
    serveSessions(
      makeSession(
        'sess-1',
        {
          exercises: [
            sessionExercise(0, 'multiple_choice', {
              ...base,
              prompt: 'Prompt 1',
              wordAudio: [{ text: 'tacno', audio: voiceAudio }],
            }),
            sessionExercise(1, 'multiple_choice', { ...base, prompt: 'Prompt 2' }),
            sessionExercise(2, 'multiple_choice', {
              ...base,
              prompt: 'Prompt 3',
              audioUrl: 'https://example.test/audio/one.mp3',
            }),
          ],
        },
        0,
      ),
    );
    serveVerdicts();
    const mc = require('@/features/lesson/exercises/MultipleChoice') as {
      MultipleChoice: (props: Record<string, unknown>) => unknown;
    };
    const spy = jest.spyOn(mc, 'MultipleChoice');
    try {
      await openSession('sess-1');
      await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
      await answerMc(true);
      await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
      await answerMc(true);
      await waitFor(() => expect(screen.getByText('Prompt 3')).toBeTruthy());
      const slotOf = (id: string) => {
        const calls = spy.mock.calls.filter((c) => (c[0].exercise as { id?: string }).id === id);
        return calls[calls.length - 1][0].slot;
      };
      expect(slotOf('sess-1:0')).toBe(0);
      expect(slotOf('sess-1:2')).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('A22-AC-4 resume with the last exercise recorded', () => {
  it('A22-AC-4: when the last exercise is already recorded, answering the one before it ends the session', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 2 });
    serveSessions(
      makeSession('sess-1', { answers: [{ index: 2, correct: true, expected: 'tacno' } as never] }, 3),
    );
    serveVerdicts();
    mockSessionComplete.mockResolvedValue(completeReply({ passed: true, total: 3, correct: 3 }));
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 2')).toBeTruthy());
    await answerMc(true);

    await waitFor(() => expect(screen.getByText('Session complete!')).toBeTruthy());
    expect(mockSessionComplete).toHaveBeenCalledTimes(1);
    const indexes = mockSessionAnswer.mock.calls.map((c) => (c[1] as { index: number }).index);
    expect(indexes).not.toContain(2);
  });
});

describe('A22-AC-3 resume with consecutive recorded exercises', () => {
  it('A22-AC-3: two recorded exercises in a row are both skipped', async () => {
    serveHome({ lessonMode: 'sessions', hearts: 2 });
    serveSessions(
      makeSession(
        'sess-1',
        {
          answers: [
            { index: 1, correct: true, expected: 'tacno' } as never,
            { index: 2, correct: true, expected: 'tacno' } as never,
          ],
        },
        4,
      ),
    );
    serveVerdicts();
    await openSession('sess-1');

    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await answerMc(true);
    await waitFor(() => expect(screen.getByText('Prompt 4')).toBeTruthy());
    expect(screen.queryByText('Prompt 2')).toBeNull();
    expect(screen.queryByText('Prompt 3')).toBeNull();
    const indexes = mockSessionAnswer.mock.calls.map((c) => (c[1] as { index: number }).index);
    expect(indexes).not.toContain(1);
    expect(indexes).not.toContain(2);
  });
});
