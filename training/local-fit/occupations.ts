/** Return only the name and value of each occupational feature, never raw text. */
import { readFileSync } from 'node:fs';
import {
  occupationNames,
  occupationProfile,
} from '../../backend/src/ai-engine/algorithms/occupation-profile';

const { documents, cvs, jobs } = JSON.parse(readFileSync(0, 'utf8')) as {
  documents: string[];
  cvs: number[];
  jobs: number[];
};
process.stdout.write(
  JSON.stringify({
    names: occupationNames,
    cvs: cvs.map((i) => occupationProfile(documents[i], 'cv')),
    jobs: jobs.map((i) => occupationProfile(documents[i], 'job')),
  }),
);
