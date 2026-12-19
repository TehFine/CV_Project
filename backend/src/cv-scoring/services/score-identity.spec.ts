import { jobHash, scoreIdentity } from './score-identity';

describe('stored score identity', () => {
  const job = {
    title: 'Backend Developer',
    description: 'Phát triển API',
    requirements: ['Service design', 'API testing'],
    tags: ['PostgreSQL', 'Docker'],
  };

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      SCORING_VERSION: 'v3',
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(['v4', 'v4.1'])(
    'keeps %s evidence separate across job sections and months, independent of sidecar toggles',
    (version) => {
      process.env.SCORING_VERSION = version;
      process.env.AI_FIT_ENABLED = 'true';
      process.env.AI_SIDECAR_ENABLED = 'true';
      jest.useFakeTimers().setSystemTime(new Date(2026, 0, 1));
      const key = jobHash(job);
      process.env.AI_SIDECAR_ENABLED = 'false';
      jest.setSystemTime(new Date(2026, 0, 30));
      expect(jobHash(job)).toEqual(key);
      expect(jobHash({ ...job, description: 'Phát triển\nAPI' })).not.toEqual(
        key,
      );
      expect(
        jobHash({ ...job, requirements: [...job.requirements].reverse() }),
      ).not.toEqual(key);
      jest.setSystemTime(new Date(2026, 1, 1));
      expect(jobHash(job)).not.toEqual(key);
    },
  );

  it('ignores Unicode composition, whitespace and order within keyword sets', () => {
    expect(
      jobHash(
        {
          ...job,
          description: '  Phát  triển\n API '.normalize('NFD'),
          tags: ['Docker', 'PostgreSQL', 'Docker'],
          requirements: [...job.requirements].reverse(),
        },
        job.title,
      ),
    ).toEqual(jobHash(job));
  });

  it('separates roles, job content, and actual file bytes', () => {
    for (const key of [
      'title',
      'description',
      'requirements',
      'tags',
    ] as const) {
      const value = job[key];
      expect(
        jobHash({
          ...job,
          [key]: Array.isArray(value) ? [...value, 'new'] : value + ' changed',
        }),
      ).not.toBe(jobHash(job));
    }
    expect(jobHash(undefined, 'QA')).not.toBe(jobHash(undefined, 'DevOps'));
    const first = scoreIdentity(Buffer.from('original'));
    expect(first.cvHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.jobHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.cvHash).not.toBe(scoreIdentity(Buffer.from('changed')).cvHash);
  });
});
