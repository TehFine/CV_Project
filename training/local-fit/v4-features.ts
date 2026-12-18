/** Label-free v4 signals, shared with NestJS. No raw CV or JD in the output. */
import { readFileSync } from 'node:fs';
import {
  prepareCandidate,
  prepareJob,
  requirementFeatures,
} from '../../backend/src/ai-engine/algorithms/fit-v4/features';

const { documents, pairs, asOf } = JSON.parse(readFileSync(0, 'utf8')) as {
  documents: string[];
  pairs: [number, number][];
  asOf: string;
};
const when = new Date(asOf + 'T12:00:00');
const cvs = new Map(
  [...new Set(pairs.map(([cv]) => cv))].map((i) => [
    i,
    prepareCandidate(documents[i], when),
  ]),
);
const jobs = new Map(
  [...new Set(pairs.map(([, jd]) => jd))].map((i) => [
    i,
    prepareJob({ description: documents[i] }),
  ]),
);
const rows = pairs.map(
  ([cv, jd]) => requirementFeatures(cvs.get(cv)!, jobs.get(jd)!).values,
);
const coverage = {
  cvCount: cvs.size,
  jobCount: jobs.size,
  cvWithDatedOrDeclaredSkills: [...cvs.values()].filter((c) =>
    [...c.skills.values()].some((s) => s.months),
  ).length,
  jobsWithSkills: [...jobs.values()].filter((j) => j.requirements.length)
    .length,
  jobsWithRequired: [...jobs.values()].filter((j) =>
    j.requirements.some((s) => s.priority === 'required'),
  ).length,
  jobsWithPreferred: [...jobs.values()].filter((j) =>
    j.requirements.some((s) => s.priority === 'preferred'),
  ).length,
  jobsWithSkillDuration: [...jobs.values()].filter((j) =>
    j.requirements.some((s) => s.minimumMonths),
  ).length,
};
process.stdout.write(
  JSON.stringify({
    columns: Object.keys(rows[0]),
    values: rows.map((row) => Object.values(row)),
    coverage,
  }),
);
