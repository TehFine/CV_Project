import { createHash } from 'node:crypto';
import type { Job } from '../../jobs/schemas/job.schema';
import {
  FIT_CHECKPOINT,
  fitEnabled,
  scoringVersion,
} from '../../ai-engine/scoring/scoring.types';

const digest = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');
const normalize = (text = '') =>
  text.normalize('NFC').trim().replace(/\s+/g, ' ');
const list = (values: string[] = []) =>
  [...new Set(values.map(normalize).filter(Boolean))].sort();

export function jobHash(
  job?: Pick<Job, 'title' | 'description' | 'requirements' | 'tags'>,
  targetPosition?: string,
) {
  return digest(
    JSON.stringify([
      normalize(job?.title),
      normalize(job?.description),
      list(job?.requirements),
      list(job?.tags),
      normalize(targetPosition) === normalize(job?.title)
        ? ''
        : normalize(targetPosition),
      // A pre-checkpoint analysis must not satisfy a new CV–JD request.
      ...(job && scoringVersion() !== 'v3' && fitEnabled()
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
