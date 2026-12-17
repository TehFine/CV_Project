import { jobHash, scoreIdentity } from './score-identity';

describe('stored score identity', () => {
  const job = {
    title: 'Backend Developer',
    description: 'Phát triển API',
    requirements: ['Service design', 'API testing'],
    tags: ['PostgreSQL', 'Docker'],
  };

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
