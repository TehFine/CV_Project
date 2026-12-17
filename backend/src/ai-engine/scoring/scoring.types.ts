import type { CategoryWeights } from './scoring-weights';

export type ModelStatus = 'success' | 'skipped' | 'unavailable' | 'error';
export type ScoringVersion = 'v1' | 'v2';
export const scoringVersion = (): ScoringVersion =>
  process.env.SCORING_VERSION === 'v1' ? 'v1' : 'v2';

export interface ScoringMetadata {
  role: string;
  hasJd: boolean;
  categoryWeights: CategoryWeights | null;
  roleScore: number;
  knnScore: number | null;
  baseScore: number;
  semanticScore: number | null;
  skillMatchScore: number | null;
  weights: { base: number; semantic: number; skillMatch: number };
  semanticStatus: ModelStatus;
  nerStatus: ModelStatus;
  fallbackUsed: boolean;
  truncated: boolean;
  durationMs: number;
  processing?: {
    cv_chunks: number;
    jd_chunks: number;
    ner_chunks?: number;
    duration_ms: number;
    truncated: boolean;
  };
}
