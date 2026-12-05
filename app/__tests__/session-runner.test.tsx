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
