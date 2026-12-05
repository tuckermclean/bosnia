/**
 * A23 practice-session tests: the Practice button on the Learn tab (A23-AC-1),
 * starting a practice session and its failures (A23-AC-2), and the Try Again
 * of a not-passed practice session's summary (the node's Purpose, third bullet).
 * Mocks and router setup follow session-runner.test.tsx. No network.
 */
import React from 'react';
import { Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { ApiError } from '@/api/client';
import type { Course } from '@/types/api';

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

jest.setTimeout(30000);

// --- Fixtures ---

/** A course of two units; `crowns` gives the crown level of each of its three skills. */
function makeCourse(crowns: [number, number, number]): Course {
  const skill = (id: string, order: number, crownLevel: number) => ({
    id,
    title: id,
    titleEn: id,
    grammarTip: null,
    orderIndex: order,
    reviewStatus: 'reviewed' as const,
    unlocked: true,
    crownLevel,
    lessons: [{ id: `lesson-${id}`, title: 'Lekcija', orderIndex: 0 }],
  });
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
        skills: [skill('skill-open', 0, crowns[0]), skill('skill-b', 1, crowns[1])],
      },
      {
        id: 'a1-u2',
        level: 'A1',
        title: 'Jedinica 2',
        titleEn: 'Unit 2',
        theme: null,
        orderIndex: 1,
        skills: [skill('skill-c', 0, crowns[2])],
      },
    ],
  } as Course;
}

function progressReply(hearts: number) {
  return {
    stats: { userId: 'u1', xp: 0, streak: 0, hearts, heartsUpdatedAt: null, lastActive: null },
    skillProgress: [],
  };
}

function serveHome(opts: { lessonMode?: unknown; crowns?: [number, number, number]; hearts?: number }) {
  mockHttpGet.mockImplementation(async (path: string) => {
    if (path === '/courses') {
      const reply: Record<string, unknown> = { courses: [makeCourse(opts.crowns ?? [0, 0, 0])] };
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

function SessionWithQueries() {
  const Screen = require('../app/session/[id]').default;
  return (
    <QueryClientProvider client={queryClient}>
      <Screen />
    </QueryClientProvider>
  );
}

function stub(label: string) {
  return function Stub() {
    return <Text>{label}</Text>;
  };
}

// `renderRouter`'s value is a promise carrying the router's getters; it is kept
// as `app` and returned inside an object (see session-runner.test.tsx).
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

const MODES: [string, { lessonMode?: unknown }][] = [
  ['fixed', { lessonMode: 'fixed' }],
  ['sessions', { lessonMode: 'sessions' }],
];

// --- A23-AC-1: shown exactly when a skill has a crown ---

describe('A23-AC-1 shown', () => {
  it.each(MODES)('A23-AC-1: with a crowned skill (lesson mode %s) the Learn tab shows Practice and its caption', async (_n, mode) => {
    serveHome({ ...mode, crowns: [0, 0, 1] }); // the crown is in the second unit
    await renderHome();

    expect(screen.getByText('Practice')).toBeTruthy();
    expect(screen.getByText('Review words from the skills you have finished')).toBeTruthy();
  });

  it.each(MODES)('A23-AC-1: with no crowned skill (lesson mode %s) there is no Practice', async (_n, mode) => {
    serveHome({ ...mode, crowns: [0, 0, 0] });
    await renderHome();

    expect(screen.queryByText('Practice')).toBeNull();
    expect(screen.queryByText('Review words from the skills you have finished')).toBeNull();
  });
});

// --- A23-AC-2: starts and failures ---

describe('A23-AC-2 starts', () => {
  it.each(MODES)('A23-AC-2: pressing Practice (lesson mode %s) posts exactly { kind: "practice" } and lands on /session/<id>', async (_n, mode) => {
    serveHome({ ...mode, crowns: [2, 0, 0] });
    mockSessionCreate.mockResolvedValue(sessionReply('prac-1'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByText('Practice'));

    await waitFor(() => expect(app).toHavePathname('/session/prac-1'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(mockSessionCreate).toHaveBeenCalledWith({ kind: 'practice' });
  });

  it('A23-AC-2: a second press while the first post is pending posts nothing', async () => {
    serveHome({ lessonMode: 'sessions', crowns: [1, 0, 0] });
    let resolveCreate: (v: unknown) => void = () => {};
    mockSessionCreate.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { app } = await renderHome();

    await fireEvent.press(screen.getByText('Practice'));
    await fireEvent.press(screen.getByText('Practice'));
    await fireEvent.press(screen.getByText('Practice'));

    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(app).toHavePathname('/home');

    await act(async () => {
      resolveCreate(sessionReply('prac-2'));
    });
    await waitFor(() => expect(app).toHavePathname('/session/prac-2'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
  });
});

describe('A23-AC-2 failures', () => {
  it('A23-AC-2: a 409 shows "Nothing to practise yet." and stays on the Learn tab', async () => {
    serveHome({ lessonMode: 'sessions', crowns: [1, 0, 0] });
    mockSessionCreate.mockRejectedValueOnce(new ApiError(409, 'Conflict'));
    const { app } = await renderHome();

    await fireEvent.press(screen.getByText('Practice'));

    await waitFor(() => expect(screen.getByText('Nothing to practise yet.')).toBeTruthy());
    expect(screen.queryByText("Couldn't start a session.")).toBeNull();
    expect(app).toHavePathname('/home');
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a plain Error', () => new Error('boom')],
    ['a TypeError (network)', () => new TypeError('Network request failed')],
  ])('A23-AC-2: %s shows "Couldn\'t start a session." and stays on the Learn tab', async (_n, make) => {
    serveHome({ lessonMode: 'fixed', crowns: [1, 0, 0] });
    mockSessionCreate.mockRejectedValueOnce(make());
    const { app } = await renderHome();

    await fireEvent.press(screen.getByText('Practice'));

    await waitFor(() => expect(screen.getByText("Couldn't start a session.")).toBeTruthy());
    expect(screen.queryByText('Nothing to practise yet.')).toBeNull();
    expect(app).toHavePathname('/home');
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
  });
});

// --- A23 Try Again: a not-passed practice session's summary ---

type SessionFixture = import('@/types/api').Session;

function practiceSession(id: string): SessionFixture {
  return {
    id,
    kind: 'practice',
    skillId: null,
    reviewStatus: 'reviewed',
    exercises: [
      {
        id: 'se-0',
        index: 0,
        type: 'multiple_choice',
        payload: { prompt: 'Prompt 1', answer: 'tacno', choices: ['tacno', 'netacno'] },
        itemIds: [],
      },
    ],
    answers: [],
    completedAt: null,
  } as unknown as SessionFixture;
}

describe('A23 Try Again', () => {
  it('A23 Try Again: a not-passed practice session shows Try Again, no Crown level, and Try Again starts a new practice session', async () => {
    serveHome({ lessonMode: 'sessions', crowns: [1, 0, 0] });
    mockSessionGet.mockImplementation(async (id: string) => {
      if (id === 'prac-1' || id === 'prac-new') return practiceSession(id);
      throw new Error(`no session ${id}`);
    });
    mockSessionAnswer.mockResolvedValue({ correct: false, expected: 'tacno' });
    mockSessionComplete.mockResolvedValue({
      stats: progressReply(3).stats,
      passed: false,
      correct: 0,
      wrong: 1,
      total: 1,
      skillComplete: false,
      crownLevel: null,
      unlockedSkillIds: [],
    });
    mockSessionCreate.mockResolvedValue(practiceSession('prac-new'));

    const app = renderRouter(
      {
        '(tabs)/home': HomeWithQueries,
        'session/[id]': SessionWithQueries,
        'lesson/[id]': stub('Lesson stub'),
      },
      { initialUrl: '/session/prac-1' },
    );
    await app;
    await waitFor(() => expect(screen.getByText('Prompt 1')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('choice-netacno'));
    await fireEvent.press(screen.getByTestId('check-button'));
    await fireEvent.press(screen.getByTestId('continue-button'));

    await waitFor(() => expect(screen.getByText('Not quite there')).toBeTruthy());
    expect(screen.queryByText(/Crown level/)).toBeNull();
    expect(screen.getByText('Try Again')).toBeTruthy();

    await fireEvent.press(screen.getByText('Try Again'));

    await waitFor(() => expect(app).toHavePathname('/session/prac-new'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(mockSessionCreate).toHaveBeenCalledWith({ kind: 'practice' });
  });
});

// --- A23-AC-2: a skill press while the practice post is pending ---

describe('A23-AC-2 starts: skill press while pending', () => {
  it.each(MODES)('A23-AC-2: a skill press while the practice post is pending (lesson mode %s) opens nothing and posts nothing', async (_n, mode) => {
    serveHome({ ...mode, crowns: [1, 0, 0] });
    let resolveCreate: (v: unknown) => void = () => {};
    mockSessionCreate.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { app } = await renderHome();

    await fireEvent.press(screen.getByText('Practice'));
    await fireEvent.press(screen.getByTestId('skill-node-skill-open'));

    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
    expect(mockSessionCreate).toHaveBeenCalledWith({ kind: 'practice' });
    expect(app).toHavePathname('/home');

    await act(async () => {
      resolveCreate(sessionReply('prac-3'));
    });
    await waitFor(() => expect(app).toHavePathname('/session/prac-3'));
    expect(mockSessionCreate).toHaveBeenCalledTimes(1);
  });
});
