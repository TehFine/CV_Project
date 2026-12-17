import { getWeights, type CategoryWeights } from './scoring-weights';
import type { ScoringMetadata } from './scoring.types';

export function isScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
}

export function keywordScore(bm25: number | null, tfidf: number | null) {
  if (!isScore(bm25)) return isScore(tfidf) ? tfidf : null;
  return isScore(tfidf) ? bm25 * 0.6 + tfidf * 0.4 : bm25;
}

export function roleBase(
  role: string,
  scores: CategoryWeights,
  hasKeywords: boolean,
  knn: number | null,
) {
  const categoryWeights = getWeights(role);
  if (!hasKeywords) categoryWeights.keywords = 0;
  const total = Object.values(categoryWeights).reduce(
    (sum: number, weight: number) => sum + weight,
    0,
  );
  let points = 0;
  for (const key of Object.keys(categoryWeights) as (keyof CategoryWeights)[]) {
    if (!isScore(scores[key])) throw new RangeError('Invalid score for ' + key);
    points += scores[key] * categoryWeights[key];
    categoryWeights[key] = (categoryWeights[key] * 100) / total;
  }
  const roleScore = points / total;
  const knnScore = isScore(knn) ? knn : null;
  const baseScore =
    knnScore === null ? roleScore : (roleScore * 80 + knnScore * 20) / 100;
  return { categoryWeights, roleScore, baseScore, knnScore };
}

export function blendScore(
  base: number,
  semantic: number | null,
  skill: number | null,
) {
  if (!isScore(base)) throw new RangeError('Invalid base score');
  const semanticPct = isScore(semantic) ? (isScore(skill) ? 15 : 20) : 0;
  const skillPct = isScore(skill) ? 15 : 0;
  const basePct = 100 - semanticPct - skillPct;
  const weights: ScoringMetadata['weights'] = {
    base: basePct / 100,
    semantic: semanticPct / 100,
    skillMatch: skillPct / 100,
  };
  const combined =
    base * basePct +
    (isScore(semantic) ? semantic * semanticPct : 0) +
    (isScore(skill) ? skill * skillPct : 0);
  return { finalScore: Math.round(combined / 100), weights };
}
