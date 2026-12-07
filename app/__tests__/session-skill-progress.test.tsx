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
