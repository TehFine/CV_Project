/**
 * huggingface.service.ts
 * ─────────────────────────────────────────────────────────────────────
 * Service giao tiếp với Python AI Sidecar (port 8001).
 *
 * Cung cấp 2 chức năng từ HuggingFace models:
 *   1. Semantic Similarity  — all-MiniLM-L6-v2 (cosine similarity CV vs JD)
 *   2. Skill NER Extraction — yashpwr/resume-ner-bert-v2 (25 entity types)
 *
 * Graceful fallback: nếu sidecar không chạy → trả về null, NestJS pipeline
 * vẫn hoạt động bình thường với các thuật toán rule-based.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { Injectable, Logger } from '@nestjs/common';

// ─── Types từ Python sidecar ──────────────────────────────────────────────
export interface HuggingFaceSkillEntity {
  word: string;
  entity_group: string;
  score: number;
}

export interface HuggingFaceAnalysis {
  // Semantic similarity (all-MiniLM-L6-v2)
  semantic_score: number;        // 0.0–1.0
  semantic_score_100: number;    // 0–100
  semantic_model: string;

  // Skill NER (resume-ner-bert-v2)
  extracted_skills: string[];
  extracted_entities: HuggingFaceSkillEntity[];
  ner_model: string;

  // Combined
  skill_match_score: number;     // 0–100
  top_missing_skills: string[];

  // Availability flags
  embedding_available: boolean;
  ner_available: boolean;
}

export interface SidecarHealth {
  status: string;
  embedding_model: string;
  ner_model: string;
  version: string;
}

// ─── Service ──────────────────────────────────────────────────────────────
@Injectable()
export class HuggingFaceService {
  private readonly logger = new Logger(HuggingFaceService.name);
  private readonly SIDECAR_URL = 'http://localhost:8001';
  private readonly TIMEOUT_MS = 15000; // 15s timeout (NER có thể chậm)

  /**
   * Gọi /analyze endpoint của Python sidecar.
   * Trả về null nếu sidecar không khả dụng (graceful fallback).
   */
  async analyze(
    cvText: string,
    jdText?: string,
    targetRole?: string,
  ): Promise<HuggingFaceAnalysis | null> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.TIMEOUT_MS);

      const response = await fetch(`${this.SIDECAR_URL}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cv_text: cvText.substring(0, 3000), // giới hạn để tránh timeout
          jd_text: jdText?.substring(0, 1500) ?? null,
          target_role: targetRole ?? null,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const err = await response.text();
        this.logger.warn(`HuggingFace sidecar trả lỗi ${response.status}: ${err}`);
        return null;
      }

      const data = (await response.json()) as HuggingFaceAnalysis;
      this.logger.log(
        `✅ HuggingFace analysis: semantic=${data.semantic_score_100}/100, ` +
        `skills=${data.extracted_skills.length}, skill_match=${data.skill_match_score}/100`,
      );
      return data;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        this.logger.warn('⏱️ HuggingFace sidecar timeout (15s) — bỏ qua, dùng fallback');
      } else {
        this.logger.warn(
          `⚠️ HuggingFace sidecar không khả dụng (${err?.message ?? err}) — bỏ qua, pipeline vẫn hoạt động`,
        );
      }
      return null;
    }
  }

  /**
   * Kiểm tra sidecar có đang chạy không.
   */
  async checkHealth(): Promise<SidecarHealth | null> {
    try {
      const response = await fetch(`${this.SIDECAR_URL}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return null;
      return (await response.json()) as SidecarHealth;
    } catch {
      return null;
    }
  }

  /**
   * Blend điểm từ HuggingFace vào score tổng thể.
   * 
   * Công thức:
   *   finalScore = ruleBasedScore * (1 - hfWeight) + hfScore * hfWeight
   * 
   * Nếu chỉ có embedding (không có NER) → weight thấp hơn.
   * Nếu có cả 2 model → weight cao hơn.
   */
  blendScore(
    ruleBasedScore: number,
    hfAnalysis: HuggingFaceAnalysis | null,
  ): {
    finalScore: number;
    hfContribution: number;
    blendDetails: {
      ruleBasedScore: number;
      semanticScore: number;
      skillMatchScore: number;
      hfWeight: number;
    } | null;
  } {
    if (!hfAnalysis) {
      return {
        finalScore: ruleBasedScore,
        hfContribution: 0,
        blendDetails: null,
      };
    }

    // Trọng số blend tùy theo model nào đang available
    const bothModels = hfAnalysis.embedding_available && hfAnalysis.ner_available;
    const hfWeight = bothModels ? 0.30 : 0.20; // 30% nếu cả 2, 20% nếu chỉ embedding

    // HF composite score = trung bình semantic + skill_match
    const hfCompositeScore = bothModels
      ? (hfAnalysis.semantic_score_100 + hfAnalysis.skill_match_score) / 2
      : hfAnalysis.semantic_score_100;

    const finalScore = Math.round(
      ruleBasedScore * (1 - hfWeight) + hfCompositeScore * hfWeight,
    );

    return {
      finalScore: Math.max(0, Math.min(100, finalScore)),
      hfContribution: Math.round(hfCompositeScore * hfWeight),
      blendDetails: {
        ruleBasedScore,
        semanticScore: hfAnalysis.semantic_score_100,
        skillMatchScore: hfAnalysis.skill_match_score,
        hfWeight,
      },
    };
  }
}
