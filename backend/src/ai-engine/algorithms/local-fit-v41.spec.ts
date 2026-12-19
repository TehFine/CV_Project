import {
  generalWeights,
  jobSimilarity,
  indexJobs,
  mixWeights,
  type TransferModel,
} from './local-fit-v41';
import { occupationNames, occupationProfile } from './occupation-profile';

describe('v4.1 job transfer', () => {
  const head = { bias: 0, cv: [0, 0], job: [0, 0], topics: [0] };
  const model: TransferModel = {
    method: 'Logistic Regression + XGBoost',
    columns: ['coverage'],
    mean: [0],
    scale: [1],
    corpus: {
      terms: [
        ['nodejs', 3],
        ['sql', 4],
      ],
      documents: 5,
      averageCvLength: 10,
    },
    basis: [[1, 0]],
    references: [[[0, 1]], [[1, 1]]],
    occupations: occupationNames,
    general: {
      relevance: head,
      level: { ...head, bias: Math.log(3) },
    },
  };

  it('gives no influence to missing words or jobs below the cosine floor', () => {
    const index = indexJobs([model.references[0]], 2);
    expect(jobSimilarity([], index)).toBe(0);
    expect(
      jobSimilarity(
        [
          [0, 0.4],
          [1, 1],
        ],
        index,
      ),
    ).toBe(0);
    expect(
      jobSimilarity(
        [
          [0, 0.5],
          [1, Math.sqrt(0.75)],
        ],
        index,
      ),
    ).toBeCloseTo(0);
    const weights = generalWeights(
      model,
      { coverage: 0 },
      [[], [], []],
      '',
      '',
    );
    expect(weights[0]).toBeCloseTo(0.5);
    expect(weights[1]).toBeCloseTo(0.125);
    expect(weights[2]).toBeCloseTo(0.375);
    expect(() => generalWeights(model, {}, [[], [], []], '', '')).toThrow(
      'coverage',
    );
  });

  it('finds the closest job and normalizes tree weights before interpolation', () => {
    const index = indexJobs(model.references, 2);
    expect(jobSimilarity([[1, 0.7]], index)).toBe(1);
    const weight = jobSimilarity(
      [
        [0, 0.4],
        [1, 0.3],
      ],
      index,
    );
    expect(weight).toBeCloseTo(0.36);
    const result = mixWeights(weight, [0.5, 0.125, 0.375], [2, 3, 3]);
    const expected = [
      0.5 * 0.64 + 0.25 * 0.36,
      0.125 * 0.64 + 0.375 * 0.36,
      0.375,
    ];
    result.forEach((x, i) => expect(x).toBeCloseTo(expected[i]));
  });

  it('puts topic interactions in CV-major order and keeps B/C conditional', () => {
    const input = {
      ...model,
      basis: [
        [1, 0],
        [0, 1],
      ],
      general: {
        relevance: { ...head, topics: [0, Math.log(3), -2, 0] },
        level: { ...head, topics: [0, 0, 0, 0] },
      },
    };
    const weights = generalWeights(
      input,
      { coverage: 0 },
      [[[0, 1]], [[1, 1]], []],
      '',
      '',
    );
    expect(weights[0]).toBeCloseTo(0.25);
    expect(weights[1]).toBeCloseTo(0.375);
    expect(weights[2]).toBeCloseTo(0.375);
  });

  it('recognizes both languages and boosts titles close to work history', () => {
    const primary = (text: string, side: 'cv' | 'job') => {
      const result = occupationProfile(text, side);
      return occupationNames[result.indexOf(Math.max(...result))];
    };
    expect(primary('Kỹ sư phần mềm', 'job')).toBe('software');
    expect(primary('Software engineer', 'job')).toBe('software');
    expect(primary('Phân tích nghiệp vụ', 'job')).toBe('businessAnalysis');
    expect(primary('Kỹ sư dữ liệu', 'job')).toBe('dataEngineering');
    expect(primary('Kế toán', 'job')).toBe('accounting');
    const summary = 'Accountant. ' + 'Summary. '.repeat(35);
    expect(primary(summary + 'Work history 2021 Software engineer', 'cv')).toBe(
      'software',
    );
    const noMatch = occupationProfile('Thông tin liên hệ', 'cv');
    expect(noMatch.every((weight) => weight === 0)).toBe(true);
  });
});
