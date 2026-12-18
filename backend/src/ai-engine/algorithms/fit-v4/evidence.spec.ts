import { compareEvidence, cvSkills } from './evidence';
import { explainRequirement } from './explanation';
import { prepareCandidate, prepareJob, requirementFeatures } from './features';
import { jobRequirements, type JobCriteria } from './requirements';

const asOf = new Date(2026, 11, 1);
function compare(cv: string, job: JobCriteria) {
  return compareEvidence(cvSkills(cv, asOf), jobRequirements(job));
}

describe('v4 skill requirements', () => {
  it('uses priority, lower bounds and one choice per group in both languages', () => {
    const rows = jobRequirements({
      title: 'Python developer',
      description:
        'Requirements:\n- Python hoặc Java tối thiểu 2 năm\nPreferred skills:\n- Docker\nResponsibilities\nTrack work in Jira',
      requirements: [
        'Có ít nhất 2 năm với Python hoặc Java',
        'Ưu tiên Nest.js',
      ],
      tags: ['java', 'Python', 'docker', 'NestJS'],
    });
    expect(rows).toEqual([
      {
        alternatives: ['python', 'java'],
        priority: 'required',
        minimumMonths: 24,
      },
      { alternatives: ['docker'], priority: 'preferred', minimumMonths: null },
      { alternatives: ['jira'], priority: 'mentioned', minimumMonths: null },
      { alternatives: ['nestjs'], priority: 'preferred', minimumMonths: null },
    ]);
  });

  it('keeps labels local to a sentence and handles negative requirements', () => {
    const rows = jobRequirements({
      description:
        'Ưu tiên Docker. React developer. Không cần PHP. Không yêu cầu Java. No Scala required. NodeJS is a plus.',
    });
    expect(rows.map((r) => [r.alternatives[0], r.priority])).toEqual([
      ['docker', 'preferred'],
      ['react', 'mentioned'],
      ['nodejs', 'preferred'],
    ]);
  });

  it('keeps explicit mandatory requirements over tags and lower priorities', () => {
    const rows = jobRequirements({
      description: 'Node.js preferred',
      requirements: ['NodeJS 1 năm', 'Node.js 2 năm'],
      tags: ['Node', 'node js'],
    });
    expect(rows).toEqual([
      { alternatives: ['nodejs'], priority: 'required', minimumMonths: 24 },
    ]);
  });

  it.each([
    ['Phải có 1.5 năm sử dụng Node.js', 18],
    ['1,5 năm kinh nghiệm Node.js', 18],
    ['NodeJS 1 năm 6 tháng', 18],
    ['1 year and 6 months with Node.js', 18],
    ['Node.js tối thiểu 18 tháng', 18],
    ['3+ years of experience with Node.js', 36],
    ['Từ 3 đến 5 năm kinh nghiệm với NodeJS', 36],
    ['2-4 yrs of Node.js', 24],
  ])('parses %s', (text, months) => {
    expect(jobRequirements({ description: text })).toEqual([
      { alternatives: ['nodejs'], priority: 'required', minimumMonths: months },
    ]);
    expect(cvSkills(text, asOf).get('nodejs')).toEqual({
      source: 'declared',
      months,
    });
  });

  it('recognizes multiword aliases and avoids partial identifiers and contact fields', () => {
    const s = cvSkills(
      'Skills\nJavaScript Node.js PostgreSQL C++ .NET Core PowerBI K8s\njava@example.invalid https://example.invalid/docker',
      asOf,
    );
    expect([...s.keys()]).toEqual([
      'javascript',
      'nodejs',
      'postgresql',
      'c++',
      '.net',
      'power bi',
      'kubernetes',
    ]);
    expect([
      ...cvSkills('Kế toán, lập báo cáo tài chính, MS Excel', asOf).keys(),
    ]).toEqual(['accounting', 'financial reporting', 'excel']);
  });
});

describe('v4 evidence of skill-specific experience', () => {
  it('merges overlapping jobs per skill, ignores school and avoids transferring years', () => {
    const s = cvSkills(
      [
        'Kinh nghiệm làm việc',
        '01/2020 - 07/2021 Phát triển API bằng Node.js',
        '01/2021 - 05/2022 Dùng NodeJS và Docker',
        '05/2022 - 05/2025 Dùng React',
        'Học vấn',
        '01/2010 - 01/2014 Java và Docker',
        'Dự án',
        'Thử nghiệm với NestJS',
        'Kỹ năng',
        'Postgres',
      ].join('\n'),
      asOf,
    );
    expect(s.get('nodejs')).toEqual({ source: 'work', months: 28 });
    expect(s.get('docker')).toEqual({ source: 'work', months: 16 });
    expect(s.get('react')).toEqual({ source: 'work', months: 36 });
    expect(s.has('java')).toBe(false);
    expect(s.get('nestjs')).toEqual({ source: 'project', months: null });
    expect(s.get('postgresql')).toEqual({ source: 'listed', months: null });
  });

  it('keeps explicit durations separate from the full length of employment', () => {
    const s = cvSkills(
      'Experience\n2020 - 2025 Used Node.js for 6 months, Java 1 year.\n2024 - 2025 Node.js',
      asOf,
    );
    expect(s.get('nodejs')).toEqual({ source: 'declared', months: 6 });
    expect(s.get('java')).toEqual({ source: 'declared', months: 12 });
  });

  it('reads an ongoing job with joined PDF headings using the specified month', () => {
    expect(
      cvSkills('Experience08/2025toPresentSoftware Developer Python', asOf).get(
        'python',
      )?.months,
    ).toBe(16);
    expect(
      cvSkills('Kinh nghiệm\nTháng 3 năm 2024 đến nay dùng React', asOf).get(
        'react',
      )?.months,
    ).toBe(33);
    expect(
      cvSkills('Experience\n01/2032 - 02/2033 Python', asOf).get('python')
        ?.months,
    ).toBeNull();
  });

  it('does not equate related tools with direct evidence, or generic seniority with tenure', () => {
    const { rows, values } = compare(
      '5 năm kinh nghiệm phát triển phần mềm. Kỹ năng NestJS, MySQL, React, JavaScript. Chưa dùng Docker. No experience with Redis.',
      {
        requirements: [
          '2 năm sử dụng NodeJS',
          'SQL',
          'Java',
          'React 2 năm',
          'Docker',
          'Redis',
        ],
      },
    );
    expect(rows.map((r) => r.status)).toEqual([
      'related',
      'related',
      'missing',
      'unknown',
      'missing',
      'missing',
    ]);
    expect(rows[0]).toMatchObject({
      source: null,
      months: null,
      related: 'nestjs',
    });
    expect(values.requiredCoverage).toBeCloseTo(1 / 6);
    expect(values.evidencedRequired).toBe(0);
    expect(explainRequirement(rows[0])).toContain('liên quan');
    expect(explainRequirement(rows[3])).toContain('chưa đủ thông tin');
    expect(explainRequirement(rows[4])).toContain('Chưa tìm thấy');
  });

  it('selects the best supported alternative once and distinguishes short or absent duration', () => {
    const { rows, values } = compare(
      'Python 1 năm, Java 3 năm, 8 tháng dùng Docker, PostgreSQL. Projects\nNode.js',
      {
        requirements: [
          '2 years with Python or Java',
          'Docker ít nhất 1 năm',
          'Postgres',
          'Ưu tiên Node.js 2 năm',
        ],
      },
    );
    expect(rows.map((r) => [r.skill, r.status])).toEqual([
      ['java', 'met'],
      ['docker', 'short'],
      ['postgresql', 'direct'],
      ['nodejs', 'unknown'],
    ]);
    expect(values.coverage).toBe(1);
    expect(values.evidencedRequired).toBeCloseTo(2 / 3);
    expect(values.monthsMet).toBeCloseTo(1 / 3);
    expect(values.monthsShort).toBeCloseTo(1 / 3);
    expect(values.monthsUnknown).toBeCloseTo(1 / 3);
    expect(explainRequirement(rows[0])).toContain('36 tháng');
    expect(explainRequirement(rows[1])).toContain('dưới mức 12 tháng');
    expect(explainRequirement(rows[2])).toContain('PostgreSQL');
  });

  it('keeps unknown jobs neutral and computes normalized role interactions across languages', () => {
    const empty = requirementFeatures(
      prepareCandidate('', asOf),
      prepareJob({}),
    );
    expect(empty.rows).toEqual([]);
    expect(Object.values(empty.values).every((x) => x === 0)).toBe(true);
    const titled = requirementFeatures(
      prepareCandidate('Kế toán', asOf),
      prepareJob({ title: 'Accountant' }),
    );
    expect(titled.values.roleCosine).toBeCloseTo(1);
    expect(titled.values.sameRole).toBe(1);
    expect(Object.values(titled.values)).toHaveLength(32);
  });
});
