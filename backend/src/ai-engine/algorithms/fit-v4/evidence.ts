import {
  coveredMonths,
  datedPeriods,
  type MonthRange,
} from '../../../cv-scoring/constants/experience';
import {
  clauses,
  durations,
  mentions,
  prepareLines,
  relatedSkills,
  type Requirement,
} from './requirements';

type Source = 'listed' | 'project' | 'work' | 'declared';
interface Evidence {
  source: Source;
  months: number | null;
}
export type CvSkills = Map<string, Evidence>;

export interface RequirementMatch extends Requirement {
  skill: string;
  source: Source | null;
  months: number | null;
  related: string | null;
  status: 'met' | 'short' | 'unknown' | 'direct' | 'related' | 'missing';
}

type Section = 'work' | 'project' | 'listed' | 'education';
const sections: [Section, RegExp][] = [
  [
    'education',
    /^(?:education|certifications?|trainings?|degrees?|hoc van|bang cap|dao tao|chung chi)\b/,
  ],
  [
    'listed',
    /^(?:(?:technical|core|professional|key|soft|other|personal) )?(?:skills?|highlights|competencies|qualifications|summary|objective|ky nang|muc tieu|tom tat|so thich|ngon ngu)\b/,
  ],
  [
    'project',
    /^(?:(?:personal|selected|key) )?(?:projects?|du an)(?:\s*[:|-]|$)/,
  ],
  [
    'work',
    /^(?:(?:(?:professional|relevant|industry|work|employment) )?experience|employment(?: history)?|work history|kinh nghiem(?: lam viec| cong tac)?|qua trinh (?:cong tac|lam viec))\b/,
  ],
];

function sectionsOf(text: string) {
  const blocks: { kind: Section; lines: string[] }[] = [
    { kind: 'listed', lines: [] },
  ];
  for (const line of prepareLines(text)) {
    const type = sections.find(([, pattern]) => pattern.test(line))?.[0];
    if (type) blocks.push({ kind: type, lines: [] });
    blocks[blocks.length - 1].lines.push(line);
  }
  return blocks;
}

function positive(text: string, index: number) {
  return !/(?:\bno\b|\bwithout|\b(?:never|not) (?:used|using|worked)|\b(?:chua|khong) (?:co|su dung|dung|biet|tung|lam viec))(?: (?:experience|in|with|kinh nghiem|voi|ve|su dung|dung|lam viec)){0,4}\s*$/.test(
    text.slice(Math.max(0, index - 65), index),
  );
}

export function cvSkills(text: string, asOf = new Date()): CvSkills {
  const skills: CvSkills = new Map();
  const intervals = new Map<string, MonthRange[]>();
  const importance = { listed: 0, project: 1, work: 2, declared: 3 };
  function record(name: string, source: Source, declared?: number) {
    const previous = skills.get(name);
    skills.set(name, {
      source:
        previous && importance[previous.source] > importance[source]
          ? previous.source
          : source,
      months: Math.max(declared ?? 0, previous?.months ?? 0) || null,
    });
  }

  for (const { kind, lines } of sectionsOf(text)) {
    if (kind === 'education') continue;
    for (const line of lines) {
      for (const clause of clauses(line)) {
        const found = mentions(clause);
        const months = durations(clause, found);
        for (const [i, item] of found.entries()) {
          if (!positive(clause, item.index)) continue;
          const stated = months.get(i);
          record(item.name, stated ? 'declared' : kind, stated);
        }
      }
    }
    if (kind !== 'work') continue;
    const body = lines.join('\n');
    const dates = datedPeriods(body, asOf);
    // Keep a role heading before its dates with that role, never the previous job.
    const starts = dates.map((date, i) => {
      const start = body.lastIndexOf('\n', date.index - 1) + 1;
      const prefix = body.slice(start, date.index);
      if (!i) return 0;
      return start >= dates[i - 1].after && prefix.length < 100
        ? start
        : date.index;
    });
    for (const [i, range] of dates.entries()) {
      const section = body
        .slice(starts[i], starts[i + 1] ?? body.length)
        .replace(/\s+/g, ' ')
        .trim();
      for (const hit of mentions(section)) {
        if (!positive(section, hit.index) || !skills.has(hit.name)) continue;
        const spans = intervals.get(hit.name) ?? [];
        spans.push(range);
        intervals.set(hit.name, spans);
      }
    }
  }
  for (const [skill, ranges] of intervals) {
    const item = skills.get(skill)!;
    const months = coveredMonths(ranges);
    // An explicit skill duration is more specific than a job's full tenure.
    // Neither sum the two nor override a declared 6 months with a 5-year role.
    if (item.months === null && months)
      skills.set(skill, { source: 'work', months });
  }
  return skills;
}

function compare(requirement: Requirement, cv: CvSkills): RequirementMatch {
  const { alternatives, minimumMonths } = requirement;
  const choices = alternatives.map((skill) => {
    const evidence = cv.get(skill);
    const related = evidence
      ? null
      : (relatedSkills[skill]?.find((s) => cv.has(s)) ?? null);
    const months = evidence?.months ?? null;
    const source = evidence?.source ?? null;
    const status = !evidence
      ? related
        ? 'related'
        : 'missing'
      : minimumMonths === null
        ? 'direct'
        : months === null
          ? 'unknown'
          : months >= minimumMonths
            ? 'met'
            : 'short';
    return {
      ...requirement,
      skill,
      related,
      months,
      source,
      status,
    } satisfies RequirementMatch;
  });
  const rank = {
    missing: 0,
    related: 1,
    unknown: 2,
    short: 3,
    direct: 4,
    met: 5,
  };
  return choices.sort(
    (a, b) =>
      rank[b.status] - rank[a.status] || (b.months ?? 0) - (a.months ?? 0),
  )[0];
}

// Counts are paired with every nullable ratio so "no requirements found"
// remains distinguishable from "there are requirements and none matched".
export function compareEvidence(cv: CvSkills, requirements: Requirement[]) {
  const rows = requirements.map((req) => compare(req, cv));
  const direct = rows.filter((r) => r.source !== null);
  const required = rows.filter((r) => r.priority === 'required');
  const preferred = rows.filter((r) => r.priority === 'preferred');
  const timed = rows.filter((r) => r.minimumMonths !== null);
  const count = (
    list: RequirementMatch[],
    status: RequirementMatch['status'],
  ) => list.filter((r) => r.status === status).length;
  const coverage = (list: RequirementMatch[]) =>
    list.filter((r) => r.source !== null).length / (list.length || 1);
  const work = direct.filter(
    (r) => r.source === 'work' || r.source === 'declared',
  );
  const project = direct.filter((r) => r.source === 'project');
  const verified = (list: RequirementMatch[]) =>
    list.filter((r) => r.status === 'met' || r.status === 'direct').length /
    (list.length || 1);
  const values = {
    requirements: rows.length,
    required: required.length,
    preferred: preferred.length,
    timed: timed.length,
    direct: direct.length,
    coverage: coverage(rows),
    requiredCoverage: coverage(required),
    preferredCoverage: coverage(preferred),
    evidencedRequired: verified(required),
    relatedCoverage: count(rows, 'related') / (rows.length || 1),
    workCoverage: work.length / (rows.length || 1),
    appliedCoverage: (work.length + project.length) / (rows.length || 1),
    projectCoverage: project.length / (rows.length || 1),
    listedCoverage:
      (direct.length - work.length - project.length) / (rows.length || 1),
    monthsMet: count(timed, 'met') / (timed.length || 1),
    monthsShort: count(timed, 'short') / (timed.length || 1),
    monthsUnknown: count(timed, 'unknown') / (timed.length || 1),
    experienceRatio:
      timed.reduce(
        (n, r) => n + Math.min(1, (r.months ?? 0) / r.minimumMonths!),
        0,
      ) / (timed.length || 1),
  };
  return { rows, values };
}
