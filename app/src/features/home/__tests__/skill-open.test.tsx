import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import HomeScreen from '../../../../app/(tabs)/home';
import { useCourses } from '@/hooks/useCourses';
import { useProgress } from '@/hooks/useProgress';
import type { Course, SkillSummary } from '@/types/api';

const mockPush = jest.fn();
// When true, SkillPath is replaced by a stub that reports a press on EVERY skill,
// locked or not, so the HomeScreen's own guard is what is exercised.
let mockStubPath = false;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@/hooks/useCourses', () => ({ useCourses: jest.fn() }));
jest.mock('@/hooks/useProgress', () => ({ useProgress: jest.fn() }));

jest.mock('@/features/home/SkillPath', () => {
  const actual = jest.requireActual('@/features/home/SkillPath');
  const mockReact = require('react');
  const { Pressable: P, Text: T } = require('react-native');
  return {
    SkillPath: (props: { unit: { skills: SkillSummary[] }; onSelectSkill: (s: SkillSummary) => void }) => {
      if (!mockStubPath) return mockReact.createElement(actual.SkillPath, props);
      return mockReact.createElement(
        mockReact.Fragment,
        null,
        props.unit.skills.map((s) =>
          mockReact.createElement(
            P,
            { key: s.id, testID: `stub-${s.id}`, onPress: () => props.onSelectSkill(s) },
            mockReact.createElement(T, null, s.titleEn),
          ),
        ),
      );
    },
  };
});

const mockedUseCourses = useCourses as jest.Mock;
const mockedUseProgress = useProgress as jest.Mock;
const baseQueryState = { isLoading: false, isError: false, data: undefined };

function skill(id: string, unlocked: boolean, lessonIds: string[]): SkillSummary {
  return {
    id,
    title: id,
    titleEn: `Skill ${id}`,
    grammarTip: null,
    orderIndex: 0,
    reviewStatus: 'reviewed',
    unlocked,
    crownLevel: 0,
    lessons: lessonIds.map((l, i) => ({ id: l, title: l, orderIndex: i })),
  };
}

const course: Course = {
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
      skills: [skill('open-skill', true, ['lesson-first', 'lesson-second']), skill('locked-skill', false, ['lesson-locked'])],
    },
  ],
};

describe('HomeScreen skill press (A07-AC-6)', () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockStubPath = false;
    mockedUseCourses.mockReset();
    mockedUseProgress.mockReset();
    mockedUseProgress.mockReturnValue({ ...baseQueryState });
    mockedUseCourses.mockReturnValue({ ...baseQueryState, data: [course] });
  });

  it('A07-AC-6: pressing an unlocked skill opens its first lesson', async () => {
    await render(<HomeScreen />);

    await fireEvent.press(screen.getByTestId('skill-node-open-skill'));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/lesson/lesson-first');
  });

  it('A07-AC-6: pressing a locked skill opens nothing', async () => {
    await render(<HomeScreen />);

    await fireEvent.press(screen.getByTestId('skill-node-locked-skill'));

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('A07-AC-6: the home screen itself ignores a press on a locked skill', async () => {
    mockStubPath = true;
    await render(<HomeScreen />);

    await fireEvent.press(screen.getByTestId('stub-locked-skill'));
    expect(mockPush).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('stub-open-skill'));
    expect(mockPush).toHaveBeenCalledWith('/lesson/lesson-first');
  });
});
