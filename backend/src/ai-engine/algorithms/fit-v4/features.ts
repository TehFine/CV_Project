import { cvSkills, compareEvidence } from './evidence';
import {
  jobRequirements,
  prepareLines,
  type JobCriteria,
} from './requirements';

// Titles and technical terms are deliberately separate from the evidence of tenure.
// A role match is a feature, never proof of a specific skill or its duration.
const families = {
  accounting:
    /\b(?:accountants?|accounting|bookkeep(?:er|ing)|accounts (?:payable|receivable)|general ledger|gaap|auditors?|ke toan|kiem toan)\b/g,
  finance:
    /\b(?:finance|financial|budgeting|banks?|banking|investments?|mortgage|tai chinh|ngan hang)\b/g,
  data: /\b(?:data (?:analys[ti]s?|scien(?:tist|ce)|engineer(?:ing)?|warehouse|analytics)|business intelligence|machine learning|statistics|power bi|tableau|phan tich du lieu|hoc may)\b/g,
  software:
    /\b(?:software (?:engineer(?:ing)?s?|developers?|development)|developers?|programmers?|backend|front ?end|full ?stack|back ?end|web development|lap trinh vien|phan mem)\b/g,
  infrastructure:
    /\b(?:devops|networking|systems? administrator|network engineer|cloud|kubernetes|linux|cybersecurity|bao mat|quan tri mang)\b/g,
  electronics:
    /\b(?:electrical|electronic[s]?|circuits?|hardware|fpga|embedded|pcb|firmware|semiconductor|dien tu)\b/g,
  engineering:
    /\b(?:mechanical|manufacturing|construction|civil engineer(?:ing)?|autocad|mechanics|co khi|xay dung)\b/g,
  quality:
    /\b(?:quality assurance|quality control|qa|test(?:ing)? engineer|test automation|software testing|tester|kiem thu)\b/g,
  management:
    /\b(?:business analyst|business analysis|project manage(?:rs?|ment)|product manage(?:rs?|ment)|program manage(?:rs?|ment)|scrum master|quan ly du an)\b/g,
  marketing:
    /\b(?:marketing|advertising|branding|seo|social media|digital marketing|tiep thi)\b/g,
  sales:
    /\b(?:sales|account executive|retail|business development|customer service|ban hang|kinh doanh)\b/g,
  design:
    /\b(?:graphic design(?:er)?|designers?|user experience|ux|ui|web design|thiet ke do hoa)\b/g,
};

// Saturate repeated phrases. Give extra weight to the opening description.
function profile(text: string) {
  const clean = prepareLines(text).join(' ');
  const weights = Object.values(families).map((pattern) =>
    Math.log1p(
      (clean.match(pattern) ?? []).length +
        2 * (clean.slice(0, 250).match(pattern) ?? []).length,
    ),
  );
  const norm = Math.hypot(...weights) || 1;
  return weights.map((v) => v / norm);
}

export function prepareCandidate(text: string, asOf: Date) {
  return { skills: cvSkills(text, asOf), profile: profile(text) };
}

export function prepareJob(job: JobCriteria) {
  return {
    requirements: jobRequirements(job),
    profile: profile(
      [
        job.title,
        job.description,
        ...(job.requirements ?? []),
        ...(job.tags ?? []),
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  };
}

export function requirementFeatures(
  candidate: ReturnType<typeof prepareCandidate>,
  job: ReturnType<typeof prepareJob>,
) {
  const { values, rows } = compareEvidence(candidate.skills, job.requirements);
  const joint = candidate.profile.map((v, i) => v * job.profile[i]);
  const roleCosine = joint.reduce((s, v) => s + v, 0);
  const dominant = (v: number[]) => v.indexOf(Math.max(...v));
  const sameRole = Number(
    roleCosine > 0 && dominant(candidate.profile) === dominant(job.profile),
  );
  const familyMatches = Object.fromEntries(
    Object.keys(families).map((key, i) => ['family_' + key, joint[i]]),
  );
  return {
    rows,
    values: { ...values, roleCosine, sameRole, ...familyMatches },
  };
}
