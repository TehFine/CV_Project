import { blendScore, keywordScore, roleBase } from './scoring-calculator';
import { categoryBreakdown, gradeFromScore, overallOf } from './scoring-grade';

const scores = {
  skills_match: 85,
  experience: 75,
  education: 80,
  format: 90,
  keywords: 70,
};
describe('scoring v2', () => {
  it.each([
    'backend',
    'frontend',
    'fullstack',
    'data',
    'mobile',
    'devops',
    'security',
    'tester',
    'unknown',
  ])('normalizes weights for %s', (role) => {
    for (const available of [true, false]) {
      const base = roleBase(role, scores, available, null);
      expect(
        Object.values(base.categoryWeights).reduce((n, w) => n + w, 0),
      ).toBeCloseTo(100);
      expect(base.categoryWeights.keywords > 0).toBe(available);
    }
  });
  it('uses role-specific weights and rounds only the final score', () => {
    const { baseScore } = roleBase('backend', scores, true, null);
    expect(baseScore).toBeCloseTo(80.2);
    expect(blendScore(baseScore, 82, 90).finalScore).toBe(82);
    expect(roleBase('frontend', scores, true, null).baseScore).not.toBe(
      baseScore,
    );
    const general = roleBase('backend', scores, false, 75);
    expect(general.baseScore).toBeCloseTo(general.roleScore * 0.8 + 15);
    expect(() =>
      roleBase('backend', { ...scores, experience: NaN }, true, null),
    ).toThrow();
    expect(() => blendScore(-1, null, null)).toThrow();
  });
  it.each([
    [null, null, 90],
    [80, null, 88],
    [null, 80, 89],
    [80, 80, 87],
    [0, 0, 63],
    [NaN, 110, 90],
    [Infinity, -5, 90],
  ])('blends valid signals %s and %s', (semantic, skill, expected) => {
    const { finalScore, weights } = blendScore(90, semantic, skill);
    expect(finalScore).toBe(expected);
    expect(weights.base + weights.semantic + weights.skillMatch).toBeCloseTo(1);
  });
  it('does not make up keyword signals', () => {
    expect(keywordScore(null, null)).toBeNull();
    expect(keywordScore(0, null)).toBe(0);
    expect(keywordScore(null, 80)).toBe(80);
    expect(keywordScore(80, 60)).toBe(72);
  });
  it('preserves zeroes and handles legacy scales', () => {
    expect(overallOf({ score: 8 })).toBe(80);
    expect(overallOf({ score: 50 })).toBe(50);
    expect(overallOf({ score: 8, analysis: { overall: 0 } })).toBe(0);
    expect(overallOf({ overall: 5, score: 5 })).toBe(5);
    expect(overallOf({})).toBeNull();
  });
  it('reads only recorded, valid criteria from old arrays and maps', () => {
    expect(categoryBreakdown({})).toEqual({});
    expect(
      categoryBreakdown({
        analysis: {
          categories: [
            { key: 'skills_match', score: 0 },
            null,
            { key: 'education', score: 110 },
          ],
        },
      }),
    ).toEqual({ skills: 0 });
    expect(
      categoryBreakdown({
        categories: { experience: 80, format: 60, placeholder: 33 },
      }),
    ).toEqual({ experience: 80, format: 60 });
    expect(overallOf({ score: -8 })).toBeNull();
  });
  it('keeps full scores bounded with renormalized criteria', () => {
    const all = {
      skills_match: 100,
      experience: 100,
      education: 100,
      format: 100,
      keywords: 100,
    };
    expect(
      blendScore(roleBase('data', all, false, 100).baseScore, 100, 100)
        .finalScore,
    ).toBe(100);
  });
  it.each([
    [0, 'D'],
    [49, 'D'],
    [50, 'C'],
    [64, 'C'],
    [65, 'B'],
    [79, 'B'],
    [80, 'A'],
    [100, 'A'],
  ] as const)('grades %i as %s', (score, grade) =>
    expect(gradeFromScore(score).grade).toBe(grade),
  );
});
