import { skills } from './knowledge-base';

describe('skill matching', () => {
  it('uses full terms, selects the longest alias and ignores repeat mentions', () => {
    const text =
      'Node.js, NODEJS, node js, Node-JS, PostgreSQL, MongoDB, React Native';
    const found = skills.extract(text);
    for (const name of ['javascript', 'sql', 'go', 'react'])
      expect(found.has(name)).toBe(false);
    expect([...found]).toEqual([
      'nodejs',
      'postgresql',
      'mongodb',
      'react native',
    ]);
  });
  it('handles punctuation and Vietnamese text without splitting words', () => {
    const found = skills.extract(
      'Kỹ năng sử dụng .NET, C#, JavaScript, React và Next.js.',
    );
    expect(found.has('java')).toBe(false);
    for (const name of ['.net', 'c#', 'javascript', 'react', 'nextjs'])
      expect(found.has(name)).toBe(true);
  });
  it('keeps specific custom tags and deduplicates aliases in the JD', () => {
    expect(
      skills.required('SQL, Postgres, PostgreSQL, Nest.js', [
        'NestJS',
        'CustomDB',
        '',
      ]),
    ).toEqual(['sql', 'postgresql', 'nestjs', 'customdb']);
  });
  it('keeps the highest weight once when criteria overlap', () => {
    const backend = skills.forRoles(['backend']);
    expect(backend.get('nodejs')).toBe(3);
    expect(backend.has('node.js')).toBe(false);
    expect(backend.get('go')).toBe(3);
  });
});
