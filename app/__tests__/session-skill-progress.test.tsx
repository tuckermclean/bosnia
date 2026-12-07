/**
 * A28 session-skill-progress tests. The first block pins A07-AC-7 (the
 * "unreviewed content" tag on a skill node of the Learn path), which A28 keeps
 * while it changes SkillNode. No network, no keys.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SkillPath } from '@/features/home/SkillPath';
import type { SkillSummary, UnitSummary } from '@/types/api';

function skill(id: string, reviewStatus: SkillSummary['reviewStatus']): SkillSummary {
  return {
    id,
    title: id,
    titleEn: `Skill ${id}`,
    grammarTip: null,
    orderIndex: 0,
    reviewStatus,
    unlocked: true,
    crownLevel: 0,
    lessons: [{ id: `${id}-l1`, title: `${id}-l1`, orderIndex: 0 }],
  };
}

function unitOf(skills: SkillSummary[]): UnitSummary {
  return { id: 'u1', level: 'A1', title: 'Jedinica 1', titleEn: 'Unit 1', theme: null, orderIndex: 0, skills };
}

describe('pin A07-AC-7: the "unreviewed content" tag on a skill node', () => {
  it('A07-AC-7: a skill with unreviewed content is tagged "unreviewed content"', async () => {
    await render(<SkillPath unit={unitOf([skill('raw', 'unreviewed')])} onSelectSkill={jest.fn()} />);
    expect(screen.getByText('unreviewed content')).toBeTruthy();
  });

  it('A07-AC-7: a reviewed skill shows no "unreviewed content" tag', async () => {
    await render(<SkillPath unit={unitOf([skill('done', 'reviewed')])} onSelectSkill={jest.fn()} />);
    expect(screen.queryByText('unreviewed content')).toBeNull();
  });

  it('A07-AC-7: only the unreviewed skill of a unit carries the tag', async () => {
    await render(
      <SkillPath
        unit={unitOf([skill('a', 'reviewed'), skill('b', 'unreviewed'), skill('c', 'reviewed')])}
        onSelectSkill={jest.fn()}
      />,
    );
    expect(screen.getAllByText('unreviewed content')).toHaveLength(1);
  });
});

// =====================================================================
// A28-AC-1..AC-4: the skill's progress on the session summary and the path.
// The progress types are not in `@/types/api` yet, so the fixtures use local
// shapes; nothing here needs them from the app.
// =====================================================================

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderRouter, screen as routerScreen, waitFor } from 'expo-router/testing-library';
import { useLessonModeStore } from '@/state/lessonModeStore';
import type { Course, Session } from '@/types/api';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace jest {
    interface Matchers<R> {
      toHavePathname(pathname: string): R;
    }
  }
}

const mockHttpGet = jest.fn();
jest.mock('@/api/client', () => ({
  ...jest.requireActual('@/api/client'),
  api: { ...jest.requireActual('@/api/client').api, get: (...args: unknown[]) => mockHttpGet(...args) },
}));

const mockSessionGet = jest.fn();
const mockSessionAnswer = jest.fn();
const mockSessionComplete = jest.fn();
jest.mock('@/api', () => ({
  ...jest.requireActual('@/api'),
  sessionsApi: {
    create: jest.fn(),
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

jest.setTimeout(30000);

interface Progress {
  wordsLearned: number;
  wordsTotal: number;
  sessionsPassed: number;
  sessionsRequired: number;
}

let queryClient: QueryClient;

function skillOf(id: string, titleEn: string, over: Partial<Course['units'][0]['skills'][0]> = {}) {
  return {
    id,
    title: id,
    titleEn,
    grammarTip: null,
    orderIndex: 0,
    reviewStatus: 'reviewed' as const,
    unlocked: true,
    crownLevel: 0,
    lessons: [{ id: `${id}-l1`, title: `${id}-l1`, orderIndex: 0 }],
    ...over,
  };
}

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
          skillOf('s0', 'Greetings', { crownLevel: 1, orderIndex: 0 }),
          skillOf('s1', 'Numbers', { orderIndex: 1 }),
          skillOf('s2', 'Colours', { orderIndex: 2 }),
        ],
      },
    ],
  };
}

const STATS = { userId: 'u1', xp: 0, streak: 0, hearts: 5, heartsUpdatedAt: null, lastActive: null };

/** Feeds the real `getCourses` and `getProgress` through the HTTP client's `get`. */
function serveHome(lessonMode: string, sessionProgress?: unknown[]) {
  mockHttpGet.mockImplementation(async (path: string) => {
    if (path === '/courses') return { courses: [makeCourse()], lessonMode };
    if (path === '/progress') {
      const reply: Record<string, unknown> = { stats: STATS, skillProgress: [] };
      if (sessionProgress) reply.sessionProgress = sessionProgress;
      return reply;
    }
    throw new Error(`unexpected GET ${path}`);
  });
}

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

function progressOf(wordsLearned: number, wordsTotal: number, sessionsPassed: number, sessionsRequired: number): Progress {
  return { wordsLearned, wordsTotal, sessionsPassed, sessionsRequired };
}

/** Opens a one-exercise session, answers it, and waits for the summary. */
async function finishSession(
  reply: Record<string, unknown>,
  opts: { kind?: string; skillId?: string | null } = {},
) {
  const passed = reply.passed !== false;
  serveHome('sessions');
  const session: Session = {
    id: 'sess-1',
    kind: opts.kind ?? 'skill',
    skillId: opts.skillId === undefined ? 's1' : opts.skillId,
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
  };
  mockSessionGet.mockResolvedValue(session);
  mockSessionAnswer.mockResolvedValue({ correct: passed, expected: 'tacno' });
  mockSessionComplete.mockResolvedValue({
    stats: STATS,
    passed: true,
    correct: 1,
    wrong: 0,
    total: 1,
    skillComplete: false,
    crownLevel: 0,
    unlockedSkillIds: [],
    ...reply,
  });
  const app = renderRouter(
    { '(tabs)/home': HomeWithQueries, 'session/[id]': SessionWithQueries },
    { initialUrl: '/session/sess-1' },
  );
  await app;
  await waitFor(() => expect(routerScreen.getByText('Prompt 1')).toBeTruthy());
  await fireEvent.press(routerScreen.getByTestId(passed ? 'choice-tacno' : 'choice-netacno'));
  await fireEvent.press(routerScreen.getByTestId('check-button'));
  await fireEvent.press(routerScreen.getByTestId('continue-button'));
  await waitFor(() => expect(routerScreen.getByText(passed ? 'Session complete!' : 'Not quite there')).toBeTruthy());
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
}

function noProgressLines() {
  expect(routerScreen.queryByText(/words learned/)).toBeNull();
  expect(routerScreen.queryByText(/sessions passed/)).toBeNull();
  expect(routerScreen.queryByText(/to go/)).toBeNull();
  expect(routerScreen.queryByText(/One more session/)).toBeNull();
  expect(routerScreen.queryByText(/more sessions to finish/)).toBeNull();
}

beforeEach(() => {
  mockHttpGet.mockReset();
  mockSessionGet.mockReset();
  mockSessionAnswer.mockReset();
  mockSessionComplete.mockReset();
  useLessonModeStore.setState({ lessonMode: 'fixed' });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});

afterEach(() => {
  queryClient.clear();
  useLessonModeStore.setState({ lessonMode: 'fixed' });
  jest.useRealTimers();
});

describe('A28-AC-1 and A28-AC-2 the summary, skill not complete', () => {
  it('A28-AC-1: passed {6,10,2,2}: "6 of 10 words learned" and "4 new words to go", no sessions-passed or One-more-session line', async () => {
    await finishSession({ passed: true, progress: progressOf(6, 10, 2, 2) });

    expect(routerScreen.getByText('6 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('4 new words to go')).toBeTruthy();
    expect(routerScreen.queryByText(/sessions passed/)).toBeNull();
    expect(routerScreen.queryByText(/One more session/)).toBeNull();
    expect(routerScreen.queryByText(/more sessions to finish/)).toBeNull();
  });

  it('A28-AC-2: passed {10,10,1,2}: "10 of 10 words learned", "1 of 2 sessions passed", "One more session to finish this skill", no words-to-go line', async () => {
    await finishSession({ passed: true, progress: progressOf(10, 10, 1, 2) });

    expect(routerScreen.getByText('10 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('1 of 2 sessions passed')).toBeTruthy();
    expect(routerScreen.getByText('One more session to finish this skill')).toBeTruthy();
    expect(routerScreen.queryByText(/new words? to go/)).toBeNull();
  });

  it('A28-AC-2: failed {3,10,0,2}: "0 of 2 sessions passed", "2 more sessions to finish this skill", "7 new words to go"', async () => {
    await finishSession({ passed: false, correct: 0, wrong: 1, progress: progressOf(3, 10, 0, 2) });

    expect(routerScreen.getByText('3 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('0 of 2 sessions passed')).toBeTruthy();
    expect(routerScreen.getByText('2 more sessions to finish this skill')).toBeTruthy();
    expect(routerScreen.getByText('7 new words to go')).toBeTruthy();
  });

  it('A28-AC-2: failed {10,10,2,2}: "One more session to finish this skill", no sessions-passed or words-to-go line', async () => {
    await finishSession({ passed: false, correct: 0, wrong: 1, progress: progressOf(10, 10, 2, 2) });

    expect(routerScreen.getByText('10 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('One more session to finish this skill')).toBeTruthy();
    expect(routerScreen.queryByText(/sessions passed/)).toBeNull();
    expect(routerScreen.queryByText(/new words? to go/)).toBeNull();
  });

  it('A28-AC-2: passed {9,10,2,2}: "1 new word to go" (singular)', async () => {
    await finishSession({ passed: true, progress: progressOf(9, 10, 2, 2) });

    expect(routerScreen.getByText('9 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('1 new word to go')).toBeTruthy();
    expect(routerScreen.queryByText('1 new words to go')).toBeNull();
  });
});

describe('A28-AC-1 the summary, skill complete', () => {
  it('A28-AC-1: {10,10,2,2} with skillComplete: words learned, "Crown level 1", "Unlocked: <titleEn>", no "to go" line', async () => {
    await finishSession({
      passed: true,
      skillComplete: true,
      crownLevel: 1,
      unlockedSkillIds: ['s2'],
      progress: progressOf(10, 10, 2, 2),
    });

    expect(routerScreen.getByText('10 of 10 words learned')).toBeTruthy();
    expect(routerScreen.getByText('Crown level 1')).toBeTruthy();
    await waitFor(() => expect(routerScreen.getByText('Unlocked: Colours')).toBeTruthy());
    expect(routerScreen.queryByText(/to go/)).toBeNull();
    expect(routerScreen.queryByText(/One more session/)).toBeNull();
    expect(routerScreen.queryByText(/more sessions to finish/)).toBeNull();
    expect(routerScreen.queryByText(/sessions passed/)).toBeNull();
  });
});

describe('A28-AC-3 no progress', () => {
  it('A28-AC-3: a practice session (progress null) shows no progress lines', async () => {
    await finishSession(
      { passed: true, crownLevel: null, progress: null },
      { kind: 'practice', skillId: null },
    );

    expect(routerScreen.getByText('Session complete!')).toBeTruthy();
    expect(routerScreen.getByText('1 / 1 correct')).toBeTruthy();
    noProgressLines();
  });

  it('A28-AC-3: a skill-session reply without a progress key shows no progress lines', async () => {
    await finishSession({ passed: true });

    expect(routerScreen.getByText('1 / 1 correct')).toBeTruthy();
    noProgressLines();
  });

  it('A28-AC-3: a passed session of a skill at crown 2 shows no progress lines though the reply has progress', async () => {
    await finishSession({
      passed: true,
      crownLevel: 2,
      skillComplete: false,
      progress: progressOf(6, 10, 2, 2),
    });

    expect(routerScreen.getByText('Crown level 2')).toBeTruthy();
    noProgressLines();
  });
});

describe('A28-AC-4 the Learn path', () => {
  async function openHome() {
    const app = renderRouter({ '(tabs)/home': HomeWithQueries }, { initialUrl: '/home' });
    await app;
    await waitFor(() => expect(routerScreen.getByTestId('skill-node-s1')).toBeTruthy());
    return app;
  }

  const entries = (extra: Partial<Progress> = {}) => [
    { skillId: 's0', ...progressOf(10, 10, 2, 2) },
    { skillId: 's1', ...progressOf(6, 10, 1, 2), ...extra },
  ];

  it('A28-AC-4: in sessions mode an unlocked uncrowned skill in sessionProgress shows "6/10" with its label', async () => {
    useLessonModeStore.setState({ lessonMode: 'sessions' });
    serveHome('sessions', entries());
    await openHome();

    await waitFor(() => expect(routerScreen.getByTestId('skill-progress-s1')).toBeTruthy());
    expect(routerScreen.getByText('6/10')).toBeTruthy();
    expect(routerScreen.getByTestId('skill-progress-s1').props.accessibilityLabel).toBe('6 of 10 words learned');
  });

  it('A28-AC-4: in sessions mode an unstarted unlocked skill (no entry) shows no count', async () => {
    useLessonModeStore.setState({ lessonMode: 'sessions' });
    serveHome('sessions', entries());
    await openHome();

    await waitFor(() => expect(routerScreen.getByTestId('skill-progress-s1')).toBeTruthy());
    expect(routerScreen.queryByTestId('skill-progress-s2')).toBeNull();
  });

  it('A28-AC-4: in sessions mode a crowned skill shows "Level 1/5" and no count, though it has an entry', async () => {
    useLessonModeStore.setState({ lessonMode: 'sessions' });
    serveHome('sessions', entries());
    await openHome();

    await waitFor(() => expect(routerScreen.getByTestId('skill-progress-s1')).toBeTruthy());
    expect(routerScreen.getByText('Level 1/5')).toBeTruthy();
    expect(routerScreen.queryByTestId('skill-progress-s0')).toBeNull();
    expect(routerScreen.queryByText('10/10')).toBeNull();
  });

  it('A28-AC-4: in fixed mode with the same reply no count shows', async () => {
    useLessonModeStore.setState({ lessonMode: 'fixed' });
    serveHome('fixed', entries());
    await openHome();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });

    expect(routerScreen.queryByTestId('skill-progress-s1')).toBeNull();
    expect(routerScreen.queryByText('6/10')).toBeNull();
  });

  it('A28-AC-4: in sessions mode with a reply without sessionProgress no count shows', async () => {
    useLessonModeStore.setState({ lessonMode: 'sessions' });
    serveHome('sessions');
    await openHome();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });

    expect(routerScreen.queryByTestId('skill-progress-s1')).toBeNull();
    expect(routerScreen.queryByText('6/10')).toBeNull();
  });
});

describe('A28-AC-3 no progress, realistic replies of an already crowned skill', () => {
  it('A28-AC-3: a passed session of an already crowned skill (skillComplete true, crown 2) shows no progress lines', async () => {
    await finishSession({
      passed: true,
      crownLevel: 2,
      skillComplete: true,
      unlockedSkillIds: [],
      progress: progressOf(10, 10, 2, 2),
    });

    expect(routerScreen.getByText('Crown level 2')).toBeTruthy();
    noProgressLines();
  });

  it('A28-AC-3: a failed session of a crown-1 skill (skillComplete false) shows no progress lines', async () => {
    await finishSession({
      passed: false,
      correct: 0,
      wrong: 1,
      crownLevel: 1,
      skillComplete: false,
      progress: progressOf(10, 10, 2, 2),
    });

    expect(routerScreen.getByText('Not quite there')).toBeTruthy();
    noProgressLines();
  });
});
