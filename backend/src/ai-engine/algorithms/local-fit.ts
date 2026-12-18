import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIT_LABELS, type LocalFit } from '../scoring/scoring.types';
import { type TfIdfService } from './tfidf.service';
import {
  compareDocuments,
  fitTokens,
  fitVocabulary,
  vectorize,
  type FitCorpus,
  type Sparse,
} from './local-fit-features';
import {
  prepareCandidate,
  prepareJob,
  requirementFeatures,
} from './fit-v4/features';
import { explainRequirement } from './fit-v4/explanation';
import type { JobCriteria } from './fit-v4/requirements';

type Split = [
  feature: number,
  cut: number,
  left: number,
  right: number,
  defaultLeft: number,
];
type Tree = (Split | number)[];
type FitModel = {
  corpus: FitCorpus;
  columns: string[];
  mean: number[];
  scale: number[];
  thresholds: number[];
  matchWeights?: number[];
  base: number[];
} & (
  | { method: 'XGBoost'; trees: Tree[] }
  | { method: 'Logistic Regression'; basis: number[][]; coef: number[][] }
);

function loadModel(version: 'v3' | 'v4') {
  const model = JSON.parse(
    readFileSync(join(__dirname, `fit-${version}.json`), 'utf8'),
  ) as FitModel;
  return { model, vocabulary: fitVocabulary(model.corpus) };
}
let v3: ReturnType<typeof loadModel> | undefined;
let v4: ReturnType<typeof loadModel> | undefined;

// XGBoost uses float32 comparisons and a learned branch for missing sparse values.
function predictTree(tree: Tree, features: Map<number, number>) {
  let node = tree[0];
  while (typeof node !== 'number') {
    const [id, threshold, left, right, defaultLeft] = node;
    const value = features.get(id);
    const takeLeft =
      value === undefined ? defaultLeft : value < Math.fround(threshold);
    node = tree[takeLeft ? left : right];
  }
  return Math.fround(node);
}

function project(vector: Sparse, basis: number[][]) {
  const coordinates = basis.map((row) =>
    vector.reduce((n, [i, x]) => n + x * row[i], 0),
  );
  const norm = Math.hypot(...coordinates) || 1;
  return coordinates.map((x) => x / norm);
}

function predict(
  model: FitModel,
  values: Record<string, number>,
  blocks: [Sparse, Sparse, Sparse],
) {
  const features = new Map<number, number>();
  const width = model.corpus.terms.length;
  const tree = model.method === 'XGBoost';
  const insert = (i: number, value: number) => {
    if (value !== 0) features.set(i, tree ? Math.fround(value) : value);
  };
  model.columns.forEach((key, i) => {
    if (!Number.isFinite(values[key]))
      throw new Error(`Missing local fit feature ${key}`);
    insert(i, (values[key] - model.mean[i]) / model.scale[i]);
  });
  blocks.forEach((block, i) => {
    const start = model.columns.length + i * width;
    for (const [index, value] of block) insert(start + index, value);
  });
  if (model.method === 'Logistic Regression') {
    // v4.py already folds the group scaling factors into the coefficients.
    const cv = project(blocks[0], model.basis);
    const jd = project(blocks[1], model.basis);
    let index = model.columns.length + blocks.length * width;
    for (const a of cv) for (const b of jd) insert(index++, a * b);
    return model.coef.map((row, k) => {
      let value = model.base[k];
      for (const [i, x] of features) value += x * row[i];
      return value;
    });
  }
  const logits = model.base.map(Math.fround);
  model.trees.forEach((tree, i) => {
    const k = i % 3;
    logits[k] = Math.fround(logits[k] + predictTree(tree, features));
  });
  const shift = (model.matchWeights ?? []).reduce(
    (sum, w, i) =>
      sum + (w * (values[model.columns[i]] - model.mean[i])) / model.scale[i],
    0,
  );
  logits[0] -= shift;
  logits[2] += shift;
  return logits;
}

/** Supplying the structured JD opts into the v4 artifact and its evidence rules. */
export function classifyLocalFit(
  cvText: string,
  jobText: string,
  tfidf: TfIdfService,
  criteria?: JobCriteria,
  asOf = new Date(),
): LocalFit | undefined {
  const { model, vocabulary } = criteria
    ? (v4 ??= loadModel('v4'))
    : (v3 ??= loadModel('v3'));
  const prepare = (text: string) =>
    vectorize(fitTokens(text, tfidf), model.corpus, vocabulary);
  const jd = prepare(jobText);
  if (!jd.length) return undefined;
  const cv = prepare(cvText);
  if (!cv.length) return undefined;
  const { values, overlap, matched, missing } = compareDocuments(cv, jd);
  const evidence = criteria
    ? requirementFeatures(prepareCandidate(cvText, asOf), prepareJob(criteria))
    : undefined;
  const logits = predict(model, { ...values, ...evidence?.values }, [
    cv.vector,
    jd.vector,
    overlap,
  ]);
  // Relative thresholds are learned on out-of-fold train probabilities.
  const weights = logits.map(
    (v, k) => Math.exp(v - Math.max(...logits)) / model.thresholds[k],
  );
  const label = (['A', 'B', 'C'] as const)[
    weights.indexOf(Math.max(...weights))
  ];
  const [a, b, c] = weights;
  const result: LocalFit = {
    method: model.method,
    score: Math.round((50 * b + 100 * c) / (a + b + c)),
    label,
    labelVi: FIT_LABELS[label],
    tfidf: values.tfidf,
    bm25: values.bm25,
    skillCoverage: jd.skills.size ? values.skillCoverage : null,
    matchedSkills: matched,
    missingSkills: missing,
  };
  if (evidence) {
    const total = a + b + c;
    result.classWeights = { A: a / total, B: b / total, C: c / total };
    const rank = { required: 0, preferred: 1, mentioned: 2 };
    result.requirements = evidence.rows
      .map((r) => ({ ...r, explanation: explainRequirement(r) }))
      .sort((x, y) => rank[x.priority] - rank[y.priority]);
    result.skillCoverage = evidence.rows.length
      ? evidence.values.coverage
      : null;
    result.matchedSkills = evidence.rows
      .filter((r) => r.source)
      .map((r) => r.skill);
    result.missingSkills = evidence.rows
      .filter((r) => !r.source)
      .map((r) => r.alternatives.join(' hoặc '));
  }
  return result;
}
