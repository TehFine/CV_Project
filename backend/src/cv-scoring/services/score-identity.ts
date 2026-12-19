import { createHash } from 'node:crypto';
import type { Job } from '../../jobs/schemas/job.schema';
import {
  FIT_CHECKPOINT,
  fitEnabled,
  isLocalScoring,
  scoringVersion,
  usesRequirementEvidence,
} from '../../ai-engine/scoring/scoring.types';

const digest = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');
const normalize = (text = '') =>
  text.normalize('NFC').trim().replace(/\s+/g, ' ');

export function jobHash(
  job?: Pick<Job, 'title' | 'description' | 'requirements' | 'tags'>,
  targetPosition?: string,
) {
  const version = scoringVersion();
  const evidence = usesRequirementEvidence(version);
  const now = new Date();
  // In v4 a line break can start a requirements section. A job ending
  // in "present" also gets a different duration at the next calendar month.
  const criteria = (s = '') =>
    evidence
      ? s
          .split(/\r\n?|\n/)
          .map(normalize)
          .filter(Boolean)
          .join('\n')
      : normalize(s);
  // v4 gives the opening of the JD extra weight, so order is significant.
  const list = (values: string[] = []) =>
    evidence
      ? values.map(criteria).filter(Boolean)
      : [...new Set(values.map(normalize).filter(Boolean))].sort();
  return digest(
    JSON.stringify([
      criteria(job?.title),
      criteria(job?.description),
      list(job?.requirements),
      list(job?.tags),
      normalize(targetPosition) === normalize(job?.title)
        ? ''
        : normalize(targetPosition),
      ...(evidence ? [now.getFullYear(), now.getMonth()] : []),
      // A pre-checkpoint analysis must not satisfy a new CV–JD request.
      ...(job && !isLocalScoring(version) && fitEnabled()
        ? [FIT_CHECKPOINT]
        : []),
    ]),
  );
}

export function scoreIdentity(
  buffer: Buffer,
  job?: Job,
  targetPosition?: string,
) {
  return {
    cvHash: digest(buffer),
    jobHash: jobHash(job, targetPosition),
    scoringVersion: scoringVersion(),
  };
}
