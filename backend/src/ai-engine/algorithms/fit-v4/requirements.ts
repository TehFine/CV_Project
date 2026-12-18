import {
  ROLE_KNOWLEDGE_BASE,
  SKILL_ALT_FORMS,
} from '../../../cv-scoring/constants/knowledge-base';
import { skillVocabulary } from '../../../cv-scoring/constants/skill-vocabulary';

export type Priority = 'required' | 'preferred' | 'mentioned';
export interface Requirement {
  alternatives: string[];
  priority: Priority;
  minimumMonths: number | null;
}
export interface JobCriteria {
  title?: string;
  description?: string;
  requirements?: string[];
  tags?: string[];
}

// Keep v3 aliases and criteria intact. Domain additions are exact phrases,
// distinct from the one-way related-skill links used only as partial evidence.
const vocabulary = skillVocabulary(
  ROLE_KNOWLEDGE_BASE,
  {},
  {
    ...SKILL_ALT_FORMS,
    accounting: ['ke toan'],
    'financial reporting': ['bao cao tai chinh'],
    'financial analysis': ['phan tich tai chinh'],
    'financial statements': [],
    'accounts payable': ['cong no phai tra'],
    'accounts receivable': ['cong no phai thu'],
    'general ledger': ['so cai'],
    'bank reconciliation': ['bank reconciliations'],
    bookkeeping: ['book keeping'],
    auditing: ['audit', 'kiem toan'],
    payroll: ['tinh luong'],
    tax: ['taxation', 'thue'],
    excel: ['microsoft excel', 'ms excel'],
    'microsoft office': ['ms office'],
    quickbooks: ['quick books'],
    gaap: ['us gaap'],
    ifrs: [],
    sap: [],
    cpa: [],
    erp: [],
    'financial modeling': ['financial modelling'],
    'business intelligence': ['bi'],
    'data analysis': ['phan tich du lieu', 'data analytics'],
    'data visualization': ['truc quan hoa du lieu', 'data visualisation'],
    'machine learning': ['hoc may', 'ml'],
    'deep learning': ['hoc sau', 'dl'],
    'project management': ['quan ly du an'],
    'data warehouse': ['data warehousing'],
    'software development': ['phat trien phan mem', 'software engineering'],
    'software testing': ['kiem thu phan mem'],
    'electrical engineering': ['ky thuat dien'],
    'circuit design': ['thiet ke mach'],
    'embedded systems': ['he thong nhung'],
    fpga: [],
    matlab: [],
    autocad: [],
    linux: [],
    aws: ['amazon web services'],
    azure: ['microsoft azure'],
    'sql server': ['microsoft sql server', 'ms sql server', 'mssql'],
    'c++': ['cpp'],
    api: ['apis'],
    english: ['tieng anh'],
  },
);

export const relatedSkills: Record<string, string[]> = {
  nodejs: ['nestjs', 'express', 'fastify', 'koa'],
  java: ['spring boot', 'hibernate'],
  python: ['django', 'flask', 'fastapi', 'pandas', 'numpy', 'scikit-learn'],
  javascript: ['react', 'vue', 'nodejs', 'angular', 'typescript'],
  react: ['nextjs', 'react native'],
  sql: ['mysql', 'postgresql', 'sql server', 'sqlite', 'oracle'],
  mongodb: ['mongoose'],
  docker: ['docker compose'],
  api: ['restful', 'graphql', 'grpc'],
  'machine learning': [
    'deep learning',
    'scikit-learn',
    'pytorch',
    'tensorflow',
  ],
  'data visualization': ['power bi', 'tableau', 'matplotlib'],
  'business intelligence': ['power bi', 'tableau', 'looker'],
  accounting: [
    'bookkeeping',
    'accounts payable',
    'accounts receivable',
    'general ledger',
  ],
  'financial reporting': ['financial statements', 'ifrs', 'gaap'],
};

export function prepareLines(text: string) {
  return text
    .normalize('NFC')
    .replace(/\S+@\S+|https?:\/\/\S+/gi, ' ')
    .replace(/[a-zA-Z]+/g, (word) =>
      vocabulary.canonicalize(word)
        ? word
        : word.replace(/([a-z])([A-Z][a-z])/g, '$1 $2'),
    )
    .replace(/(\d{4})to\s*(?=\d|present|current)/gi, '$1 to ')
    .replace(
      /\b(Experience|History|Skills|Education|Projects)(?=\d|[A-Z])/g,
      '$1 ',
    )
    .replace(/([a-z])(\d{1,2}\/\d{4})/gi, '$1 $2')
    .replace(/(\d{4}|Present|Current)([A-Z][a-z])/g, '$1 $2')
    .replace(
      /\b(GO|Go)(?=\s+(?:and|developer|language|programming)|[,;/]|$)/gm,
      'Golang',
    )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[–—]/g, '-')
    .replace(
      /\b(\d{1,2})\s*(?:years?|yrs?|nam)\s*(?:(?:and|va)\s+)?(\d{1,2})\s*(?:months?|mos|thang)\b/g,
      (_, years: string, months: string) =>
        String(Number(years) * 12 + Number(months)) + ' months',
    )
    .replace(/\r\n?|\u2022|[▪●]/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

// These aliases regularly mean ordinary words or headings in English CVs.
const ambiguous = new Set([
  'next',
  'less',
  'actions',
  'requirement',
  'safe',
  'ba',
  'bi',
  'es',
  'go',
  'rest',
  'r',
  'spring',
  'lean',
  'planning',
  'budget',
]);
export function mentions(text: string) {
  return vocabulary.mentions(text).filter((m) => !ambiguous.has(m.form));
}

const duration =
  /(?<![\d/])(\d{1,3}(?:[.,]\d+)?)\s*(?:\+|(?:-|to|den)\s*\d{1,3})?\s*(years?|yrs?|months?|mos|nam|thang)\b/g;
type Mention = ReturnType<typeof mentions>[number];
const either = /^\s*(?:or|hoac|\/)\s*$/;
const conjunction = /^\s*(?:and|va|&)\s*$/;

// Associate a number only with adjacent skills. A generic "five years of work
// experience" preceding an unrelated sentence never supplies skill tenure.
export function durations(clause: string, found: Mention[]) {
  const result = new Map<number, number>();
  for (const match of clause.matchAll(duration)) {
    const factor = /^(?:months?|mos|thang)$/.test(match[2]) ? 1 : 12;
    const months = Math.round(Number(match[1].replace(',', '.')) * factor);
    if (months < 1 || months > 600) continue;
    const end = match.index + match[0].length;
    const candidates = found.flatMap((s, i) => {
      const before = s.end <= match.index;
      const gap = (
        before ? clause.slice(s.end, match.index) : clause.slice(end, s.index)
      ).trim();
      if (
        gap.length > 72 ||
        !/^(?:(?:of|as|a|an|hands-on|professional|development|developing|using|in|with|work|working|for|at|least|minimum|over|more|than|experience|exp|kinh|nghiem|lap|trinh|voi|su|dung|lam|viec|phat|trien|it|nhat|toi|thieu|tren|tu|ve|bang|co|yeu|cau|bat|buoc|tro|len|thuc|te|lien|tuc|trong)\b|[\s:+()-])*$/.test(
          gap,
        )
      )
        return [];
      return [{ i, gap: gap.length }];
    });
    const nearest = candidates.sort((a, b) => a.gap - b.gap)[0];
    if (!nearest) continue;
    const set = (i: number) =>
      result.set(i, Math.max(result.get(i) ?? 0, months));
    set(nearest.i);
    // Same duration can govern a tight list, e.g. "3 years with Python or Java".
    for (const direction of [-1, 1]) {
      for (
        let j = nearest.i + direction;
        j >= 0 && j < found.length;
        j += direction
      ) {
        const left = Math.min(j, j - direction);
        const gap = clause.slice(found[left].end, found[left + 1].index);
        if (!either.test(gap) && !conjunction.test(gap)) break;
        set(j);
      }
    }
  }
  return result;
}

const optional =
  /\b(?:preferred|preferably|desirable|desired|optional|bonus|nice[- ]to[- ]have|a plus|an advantage|not required|uu tien|diem cong|loi the|khong bat buoc)\b/;
const mandatory =
  /(?:^requirements?:|\b(?:must(?:[- ]have)?|required|requires?|essential|mandatory|minimum|at least|bat buoc|yeu cau|toi thieu|it nhat|phai co)\b)/;
const header =
  /^(?:requirements?|required (?:skills|qualifications)|minimum qualifications|must[- ]haves?|yeu cau(?: cong viec)?|bat buoc|preferred(?: qualifications| skills)?|nice[- ]to[- ]have|uu tien)\s*:?$/;
const reset =
  /^(?:about|benefits|responsibilities|job description|overview|what we offer|quyen loi|mo ta cong viec)\b/;

export function clauses(line: string) {
  return line
    .split(
      /(?:[;!?|]|\.(?=\s|$)|,(?!\d)|\s+(?:and|va|but|nhung)\s+(?=must|required|preferred|uu tien|bat buoc))\s*/,
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

export function jobRequirements(job: JobCriteria) {
  const byGroup = new Map<string, Requirement>();
  const rank = { required: 2, preferred: 1, mentioned: 0 };
  function add(entry: Requirement) {
    const key = [...entry.alternatives].sort().join('|');
    const prev = byGroup.get(key);
    if (
      !prev ||
      rank[entry.priority] > rank[prev.priority] ||
      (entry.priority === prev.priority &&
        (entry.minimumMonths ?? 0) > (prev.minimumMonths ?? 0))
    ) {
      byGroup.set(key, entry);
    }
  }
  function parse(text: string, initial: Priority) {
    let section = initial;
    // A heading governs subsequent lines. A qualifier within one sentence
    // governs its comma-separated items, never the following sentence.
    for (const line of prepareLines(text).flatMap((s) => s.split(/[.!?]\s+/))) {
      if (header.test(line)) {
        section = optional.test(line) ? 'preferred' : 'required';
        continue;
      }
      if (reset.test(line)) section = initial;
      let priority = section;
      for (const clause of clauses(line)) {
        if (
          /^(?:[-*]\s*)?(?:no experience (?:in|with)|khong (?:yeu cau|can))\b/.test(
            clause,
          ) ||
          /\bno .{1,30} required\b/.test(clause)
        )
          continue;
        if (optional.test(clause)) priority = 'preferred';
        else if (mandatory.test(clause)) priority = 'required';
        const skills = mentions(clause);
        const months = durations(clause, skills);
        for (let i = 0; i < skills.length; i++) {
          const options = [skills[i].name];
          const minimum = months.get(i) ?? null;
          while (
            i + 1 < skills.length &&
            either.test(clause.slice(skills[i].end, skills[i + 1].index)) &&
            (months.get(i + 1) ?? minimum) === minimum
          ) {
            options.push(skills[++i].name);
          }
          add({
            alternatives: [...new Set(options)],
            priority:
              minimum && priority === 'mentioned' ? 'required' : priority,
            minimumMonths: minimum,
          });
        }
      }
    }
  }
  parse(job.title ?? '', 'mentioned');
  parse(job.description ?? '', 'mentioned');
  for (const s of job.requirements ?? []) parse(s, 'required');
  for (const tag of job.tags ?? []) parse(tag, 'mentioned');
  const all = [...byGroup.values()];
  // A title or tag must not turn an alternative into two mandatory skills.
  const options = new Set(
    all.filter((r) => r.alternatives.length > 1).flatMap((r) => r.alternatives),
  );
  return all.filter(
    (r) =>
      r.priority !== 'mentioned' ||
      r.alternatives.length > 1 ||
      !options.has(r.alternatives[0]),
  );
}
