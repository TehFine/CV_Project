import type { RequirementMatch } from '../algorithms/fit-v4/evidence';
import type { CategoryWeights } from './scoring-weights';

export type ModelStatus = 'success' | 'skipped' | 'unavailable' | 'error';
export type ScoringVersion = 'v1' | 'v2' | 'v3' | 'v4' | 'v4.1';
export const usesRequirementEvidence = (
  version: ScoringVersion,
): version is 'v4' | 'v4.1' => version === 'v4' || version === 'v4.1';
export function scoringVersion(): ScoringVersion {
  const version = process.env.SCORING_VERSION;
  return version === 'v1' ||
    version === 'v2' ||
    version === 'v4' ||
    version === 'v4.1'
    ? version
    : 'v3';
}
export const isLocalScoring = (version: ScoringVersion) =>
  version === 'v3' || usesRequirementEvidence(version);

export const FIT_CHECKPOINT = 1850;
export const fitEnabled = () =>
  process.env.AI_SIDECAR_ENABLED !== 'false' &&
  process.env.AI_FIT_ENABLED !== 'false';

// These are CV–JD classes. Grade A on the 100-point scale has a different meaning.
export const FIT_LABELS = {
  A: 'Không phù hợp',
  B: 'Có tiềm năng phù hợp',
  C: 'Phù hợp',
} as const;
export type FitAssessment =
  | {
      status: 'success';
      checkpoint: typeof FIT_CHECKPOINT;
      label: keyof typeof FIT_LABELS;
      labelVi: (typeof FIT_LABELS)[keyof typeof FIT_LABELS];
      truncated: boolean;
    }
  | { status: 'unavailable' | 'error' };

export interface LocalFit {
  method: string;
  score: number;
  label: keyof typeof FIT_LABELS;
  labelVi: (typeof FIT_LABELS)[keyof typeof FIT_LABELS];
  tfidf: number;
  bm25: number;
  skillCoverage: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  requirements?: (RequirementMatch & { explanation: string })[];
  // Threshold-adjusted class weights for the score, not hiring probabilities.
  classWeights?: Record<keyof typeof FIT_LABELS, number>;
  // Mixture weight of the branch trained for similar jobs (v4.1).
  contextWeight?: number;
}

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
  fit?: FitAssessment;
  localFit?: LocalFit;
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
