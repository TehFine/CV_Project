import { project, type FitCorpus, type Sparse } from './local-fit-features';
import { occupationNames, occupationProfile } from './occupation-profile';

type Head = {
  bias: number;
  lexical?: number[];
  requirements?: number[];
  cv: number[];
  job: number[];
  overlap?: number[];
  topics: number[];
  roles?: number[];
  roleTopic?: number[];
  topicRole?: number[];
};

export type TransferModel = {
  method: 'Logistic Regression + XGBoost';
  corpus: FitCorpus;
  columns: string[];
  mean: number[];
  scale: number[];
  basis: number[][];
  references: Sparse[];
  occupations: string[];
  general: { relevance: Head; level: Head };
};

function dot(vector: Sparse, row: number[] | undefined) {
  return row ? vector.reduce((sum, [i, x]) => sum + x * row[i], 0) : 0;
}

function interaction(a: number[], b: number[], row: number[] | undefined) {
  if (!row) return 0;
  let k = 0;
  let total = 0;
  for (const u of a) for (const v of b) total += u * v * row[k++];
  return total;
}

// Invert the sparse JD matrix once. Scoring touches only terms in the query.
// The references contain no CV vectors, labels or job identifiers.
export function indexJobs(references: Sparse[], width: number) {
  const terms = Array.from({ length: width }, (): Sparse => []);
  references.forEach((row, j) => {
    for (const [i, weight] of row) terms[i].push([j, weight]);
  });
  return { terms, count: references.length };
}

// Both sides are normalized over the learned vocabulary. Unseen terms still
// contribute to TF-IDF and BM25 in compareDocuments.
export function jobSimilarity(
  job: Sparse,
  index: ReturnType<typeof indexJobs>,
) {
  const norm = Math.sqrt(job.reduce((sum, [, x]) => sum + x * x, 0));
  if (!norm) return 0;
  const products = new Float64Array(index.count);
  for (const [i, x] of job) {
    for (const [j, weight] of index.terms[i]) products[j] += x * weight;
  }
  const cosine = Math.max(0, ...products) / norm;
  if (cosine >= 1 - 1e-12) return 1;
  return Math.max(0, 2 * cosine - 1) ** 2;
}

export function generalWeights(
  model: TransferModel,
  values: Record<string, number>,
  [cv, jd, overlap]: [Sparse, Sparse, Sparse],
  cvText: string,
  jobText: string,
) {
  if (model.occupations.join() !== occupationNames.join()) {
    throw new Error('Unexpected local fit occupation order');
  }
  const dense = model.columns.map((key, i) => {
    if (!Number.isFinite(values[key]))
      throw new Error(`Missing local fit feature ${key}`);
    return (values[key] - model.mean[i]) / model.scale[i];
  });
  const cvTopics = project(cv, model.basis);
  const jdTopics = project(jd, model.basis);
  const cvRoles = occupationProfile(cvText, 'cv');
  const jdRoles = occupationProfile(jobText, 'job');

  function probability(head: Head) {
    // Feature scales and the logit offset are included in the artifact.
    let value = head.bias;
    const offset = head.lexical?.length ?? 0;
    head.lexical?.forEach((w, i) => (value += dense[i] * w));
    head.requirements?.forEach((w, i) => (value += dense[offset + i] * w));
    value += dot(cv, head.cv) + dot(jd, head.job) + dot(overlap, head.overlap);
    value += interaction(cvTopics, jdTopics, head.topics);
    value += interaction(cvRoles, jdRoles, head.roles);
    value += interaction(cvRoles, jdTopics, head.roleTopic);
    value += interaction(cvTopics, jdRoles, head.topicRole);
    return 1 / (1 + Math.exp(-value));
  }

  const p = probability(model.general.relevance);
  const q = probability(model.general.level);
  return [1 - p, p * (1 - q), p * q];
}

export function mixWeights(
  weight: number,
  general: number[],
  context: number[],
) {
  // The legacy XGBoost code returns relative odds, so normalize before mixing.
  const total = context.reduce((sum, v) => sum + v, 0);
  return general.map(
    (v, i) => (1 - weight) * v + (weight * context[i]) / total,
  );
}
