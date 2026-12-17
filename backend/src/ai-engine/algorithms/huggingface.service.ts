import { SKILL_ALT_FORMS } from '../../cv-scoring/constants/knowledge-base';
import { Injectable, Logger } from '@nestjs/common';
import { isScore } from '../scoring/scoring-calculator';
import type { ModelStatus, ScoringMetadata } from '../scoring/scoring.types';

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
  version: string;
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

  async analyze(
    cvText: string,
    jdText?: string,
    targetRole?: string,
    requiredSkills: string[] = [],
    includeNer = true,
  ): Promise<HuggingFaceAnalysis | null> {
    if (process.env.AI_SIDECAR_ENABLED === 'false') return null;
    const start = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const response = await fetch(this.url + '/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cv_text: cvText,
          jd_text: jdText || null,
          include_ner: includeNer,
          target_role: targetRole ?? null,
          required_skills: requiredSkills,
          skill_aliases: SKILL_ALT_FORMS,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn('AI fallback HTTP ' + response.status);
        return null;
      }
      const data = parseAnalysis(
        (await response.json()) as Record<string, unknown>,
      );
      this.logger.log(
        'Semantic=' +
          data.semantic_status +
          ' NER=' +
          data.ner_status +
          ' ms=' +
          (Date.now() - start),
      );
      return data;
    } catch {
      this.logger.warn(
        controller.signal.aborted
          ? 'AI fallback (timeout)'
          : 'AI fallback (connection or invalid response)',
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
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
