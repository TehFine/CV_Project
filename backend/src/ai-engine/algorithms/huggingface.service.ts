import { SKILL_ALT_FORMS } from '../../cv-scoring/constants/knowledge-base';
import { Injectable, Logger } from '@nestjs/common';
import { isScore } from '../scoring/scoring-calculator';
import {
  FIT_CHECKPOINT,
  FIT_LABELS,
  fitEnabled,
  type FitAssessment,
  type ModelStatus,
  type ScoringMetadata,
} from '../scoring/scoring.types';

export interface HuggingFaceAnalysis {
  semantic_score_100: number | null;
  skill_match_score: number | null;
  semantic_status: ModelStatus;
  ner_status: ModelStatus;
  semantic_model: string;
  ner_model: string;
  extracted_skills: string[];
  top_missing_skills: string[];
  processing?: ScoringMetadata['processing'];
}

export interface SidecarHealth {
  status: string;
  embedding_model: string;
  ner_model: string;
  fit_model?: string;
  fit_checkpoint?: number;
  version: string;
}

export function parseFit(data: Record<string, unknown>): FitAssessment {
  const { label, checkpoint, truncated } = data;
  if (
    checkpoint !== FIT_CHECKPOINT ||
    (label !== 'A' && label !== 'B' && label !== 'C') ||
    typeof truncated !== 'boolean'
  ) {
    return { status: 'error' };
  }
  return {
    status: 'success',
    checkpoint,
    label,
    labelVi: FIT_LABELS[label],
    truncated,
  };
}

function status(value: unknown, loaded: unknown, score: unknown): ModelStatus {
  if (value === 'error' || value === 'skipped' || value === 'unavailable')
    return value;
  return value === 'success' && loaded === true && isScore(score)
    ? 'success'
    : 'error';
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((s): s is string => typeof s === 'string')
    : [];
}

export function parseAnalysis(
  data: Record<string, unknown>,
): HuggingFaceAnalysis {
  const semantic = data.semantic_score_100;
  const skill = data.skill_match_score;
  const semantic_status = status(
    data.semantic_status,
    data.embedding_available,
    semantic,
  );
  const ner_status = status(data.ner_status, data.ner_available, skill);
  const processing = data.processing as ScoringMetadata['processing'];
  return {
    semantic_status,
    ner_status,
    semantic_score_100:
      semantic_status === 'success' && isScore(semantic) ? semantic : null,
    skill_match_score:
      ner_status === 'success' && isScore(skill) ? skill : null,
    semantic_model:
      typeof data.semantic_model === 'string' ? data.semantic_model : '',
    ner_model: typeof data.ner_model === 'string' ? data.ner_model : '',
    extracted_skills: strings(data.extracted_skills),
    top_missing_skills: strings(data.top_missing_skills),
    processing:
      processing &&
      [
        processing.cv_chunks,
        processing.jd_chunks,
        processing.duration_ms,
      ].every(Number.isFinite) &&
      typeof processing.truncated === 'boolean'
        ? {
            cv_chunks: processing.cv_chunks,
            jd_chunks: processing.jd_chunks,
            ner_chunks: Number.isFinite(processing.ner_chunks)
              ? processing.ner_chunks
              : undefined,
            duration_ms: processing.duration_ms,
            truncated: processing.truncated,
          }
        : undefined,
  };
}

@Injectable()
export class HuggingFaceService {
  private readonly logger = new Logger(HuggingFaceService.name);
  private readonly url = (
    process.env.AI_SIDECAR_URL || 'http://127.0.0.1:8001'
  ).replace(/\/$/, '');
  private readonly timeout =
    Number(process.env.AI_SIDECAR_TIMEOUT_MS) > 0
      ? Number(process.env.AI_SIDECAR_TIMEOUT_MS)
      : 15000;
  private readonly fitTimeout =
    Number(process.env.AI_FIT_TIMEOUT_MS) > 0
      ? Number(process.env.AI_FIT_TIMEOUT_MS)
      : 120000;

  private async post(
    path: '/analyze' | '/fit',
    body: Record<string, unknown>,
    timeout: number,
  ): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(this.url + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn(path + ' HTTP ' + response.status);
        return null;
      }
      const data: unknown = await response.json();
      return data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null;
    } catch {
      this.logger.warn(
        path + (controller.signal.aborted ? ' timeout' : ' unavailable'),
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async classifyFit(cvText: string, jdText: string): Promise<FitAssessment> {
    if (!fitEnabled() || !jdText.trim() || !cvText.trim())
      return { status: 'unavailable' };
    const data = await this.post(
      '/fit',
      { cv_text: cvText, jd_text: jdText },
      this.fitTimeout,
    );
    return data ? parseFit(data) : { status: 'unavailable' };
  }

  async analyze(
    cvText: string,
    jdText?: string,
    targetRole?: string,
    requiredSkills: string[] = [],
    includeNer = true,
  ): Promise<HuggingFaceAnalysis | null> {
    if (process.env.AI_SIDECAR_ENABLED === 'false') return null;
    const start = Date.now();
    const result = await this.post(
      '/analyze',
      {
        cv_text: cvText,
        jd_text: jdText || null,
        include_ner: includeNer,
        target_role: targetRole ?? null,
        required_skills: requiredSkills,
        skill_aliases: SKILL_ALT_FORMS,
      },
      this.timeout,
    );
    if (!result) return null;
    const analysis = parseAnalysis(result);
    this.logger.log(
      `Semantic=${analysis.semantic_status} NER=${analysis.ner_status} ms=${Date.now() - start}`,
    );
    return analysis;
  }

  async checkHealth(): Promise<SidecarHealth | null> {
    try {
      const response = await fetch(this.url + '/health', {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok ? ((await response.json()) as SidecarHealth) : null;
    } catch {
      return null;
    }
  }
}
