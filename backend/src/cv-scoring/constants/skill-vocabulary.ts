/**
 * Match the longest complete skill name at each position. For example Node.js
 * counts once, without crediting the "js" alias of JavaScript a second time.
 */
export function skillVocabulary(
  roles: Record<string, string[]>,
  weights: Record<string, Record<string, number>>,
  aliases: Record<string, string[]>,
) {
  const canonical = new Map<string, string>();
  for (const name of Object.values(roles).flat()) canonical.set(name, name);
  for (const [name, forms] of Object.entries(aliases)) {
    canonical.set(name, name);
    for (const form of forms) canonical.set(form, name);
  }
  const names = [...canonical.keys()]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'));
  const pattern = new RegExp(
    '(?<![\\p{L}\\p{N}.])(?:' + names.join('|') + ')(?![\\p{L}\\p{N}])',
    'gu',
  );

  const normalize = (text: string) =>
    text.toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
  function extract(text: string) {
    const matches = new Set<string>();
    for (const match of normalize(text).matchAll(pattern)) {
      matches.add(canonical.get(match[0])!);
    }
    return matches;
  }

  function forRoles(roleNames: string[]) {
    const criteria = new Map<string, number>();
    for (const role of roleNames) {
      for (const keyword of roles[role] ?? []) {
        const name = canonical.get(keyword)!;
        const weight = weights[role]?.[keyword] ?? 1;
        criteria.set(name, Math.max(criteria.get(name) ?? 0, weight));
      }
    }
    return criteria;
  }

  function required(description: string, tags: string[]) {
    const criteria = extract(description);
    for (const tag of tags) {
      const term = normalize(tag);
      // Preserve specialist tags outside the vocabulary, but never turn an
      // entire sentence in job.requirements into a required skill.
      if (term && term.length <= 40 && extract(term).size === 0)
        criteria.add(term);
    }
    return [...criteria];
  }

  return {
    extract,
    mentions: (text: string) => {
      const normalized = normalize(text);
      return [...normalized.matchAll(pattern)].map((match) => ({
        name: canonical.get(match[0])!,
        form: match[0],
        index: match.index,
        end: match.index + match[0].length,
      }));
    },
    forRoles,
    required,
    canonicalize: (term: string) => canonical.get(normalize(term)),
  };
}
