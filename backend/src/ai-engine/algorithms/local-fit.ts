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
} from './local-fit-features';

type Split = [
  feature: number,
  cut: number,
  left: number,
  right: number,
  defaultLeft: number,
];
type Tree = (Split | number)[];
type Feature = keyof ReturnType<typeof compareDocuments>['values'];
interface FitModel {
  method: 'XGBoost';
  corpus: FitCorpus;
  columns: Feature[];
  mean: number[];
  scale: number[];
  thresholds: number[];
  matchWeights: number[];
  base: number[];
  trees: Tree[];
}

const model = JSON.parse(
  readFileSync(join(__dirname, 'fit-v3.json'), 'utf8'),
) as FitModel;
const vocabulary = fitVocabulary(model.corpus);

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

export function classifyLocalFit(
  cvText: string,
  jobText: string,
  tfidf: TfIdfService,
): LocalFit | undefined {
  const prepare = (text: string) =>
    vectorize(fitTokens(text, tfidf), model.corpus, vocabulary);
  const jd = prepare(jobText);
  if (!jd.length) return undefined;
  const cv = prepare(cvText);
  if (!cv.length) return undefined;
  const { values, overlap, matched, missing } = compareDocuments(cv, jd);

  const features = new Map<number, number>();
  model.columns.forEach((key, i) => {
    const value = (values[key] - model.mean[i]) / model.scale[i];
    if (value !== 0) features.set(i, Math.fround(value));
  });
  // Same sparse layout as training/local-fit/train.py.
  [cv.vector, jd.vector, overlap].forEach((block, i) => {
    const start = model.columns.length + i * vocabulary.size;
    for (const [index, value] of block)
      features.set(start + index, Math.fround(value));
  });
  const logits = model.base.map(Math.fround);
  model.trees.forEach((tree, i) => {
    const k = i % 3;
    logits[k] = Math.fround(logits[k] + predictTree(tree, features));
  });
  // Relative thresholds are learned on out-of-fold train probabilities.
  const shift = model.matchWeights.reduce(
    (sum, w, i) =>
      sum + (w * (values[model.columns[i]] - model.mean[i])) / model.scale[i],
    0,
  );
  logits[0] -= shift;
  logits[2] += shift;
  const weights = logits.map(
    (v, k) => Math.exp(v - Math.max(...logits)) / model.thresholds[k],
  );
  const label = (['A', 'B', 'C'] as const)[
    weights.indexOf(Math.max(...weights))
  ];
  const [a, b, c] = weights;
  return {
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
}
