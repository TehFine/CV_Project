import {
  fitEnabled,
  isLocalScoring,
  scoringVersion,
  usesRequirementEvidence,
  type ScoringMetadata,
  type ScoringVersion,
} from './scoring/scoring.types';
import { gradeFromScore } from './scoring/scoring-grade';
import {
  blendScore,
  keywordScore,
  roleBase,
} from './scoring/scoring-calculator';
import { Injectable } from '@nestjs/common';
import { TfIdfService } from './algorithms/tfidf.service';
import { NaiveBayesService } from './algorithms/naive-bayes.service';
import { KnnService } from './algorithms/knn.service';
import { Bm25Service } from './algorithms/bm25.service';
import { classifyLocalFit } from './algorithms/local-fit';
import { ExpertSystemService } from './algorithms/expert-system.service';
import { HuggingFaceService } from './algorithms/huggingface.service';
import { analyzeCVLocal, skills } from '../cv-scoring/constants/knowledge-base';

// ──────────────────────────────────────────────────────────────
// Scoring response shared with historical records
// ──────────────────────────────────────────────────────────────

export interface AiEngineCategory {
  key: string;
  label: string;
  score: number;
  feedback: string;
  suggestions: string[];
}

export interface AiEngineResult {
  scoringVersion?: ScoringVersion;
  scoringMetadata?: ScoringMetadata;
  // Core
  isValidCv: boolean;
  spamReason: string;
  overall: number; // 0–100
  grade: 'A' | 'B' | 'C' | 'D';
  gradeLabel: string;

  // Level
  level_assessment: string;
  level_assessment_reason: string;

  // Roles
  recommended_roles: string[];

  // Project
  project_quality: string;

  // Skills
  skill_analysis: {
    used_in_projects: string[];
    listed_only: string[];
  };

  // Feedback
  strengths: string[];
  improvements: string[];
  review: string;

  // Categories
  categories: AiEngineCategory[];

  // Employer
  employer_insight: {
    hire_recommendation: string;
    interview_focus: string[];
    onboarding_risk: string;
  };

  // Meta
  analysisSource: 'ai_engine_local';
  confidence: {
    naiveBayes: number;
    tfidfSimilarity: number | null;
    knnPrimaryRole: string;
    expertSystemConfidence: number;
    // HuggingFace sidecar (optional — null nếu sidecar không chạy)
    huggingFace: {
      semanticScore: number | null;
      skillMatchScore: number | null;
      extractedSkills: string[];
      missingSkills: string[];
      blendWeight: number;
      embeddingModel: string;
      nerModel: string;
    } | null;
  };
}

// ──────────────────────────────────────────────────────────────
@Injectable()
export class AiEngineService {
  constructor(
    private readonly tfidf: TfIdfService,
    private readonly naiveBayes: NaiveBayesService,
    private readonly knn: KnnService,
    private readonly bm25: Bm25Service,
    private readonly expertSystem: ExpertSystemService,
    private readonly huggingFace: HuggingFaceService,
  ) {}

  /**
   * Full CV analysis pipeline — no API key required.
   *
   * @param cvText   - Extracted plain text from CV
   * @param jobTitle - Job posting title (optional)
   * @param jobDescription - Job posting description (optional)
   * @param jobRequirements - Array of requirement strings (optional)
   * @param jobTags  - Array of tag/keyword strings (optional)
   */
  async analyzeCV(params: {
    cvText: string;
    jobTitle?: string;
    jobDescription?: string;
    jobRequirements?: string[];
    jobTags?: string[];
  }): Promise<AiEngineResult> {
    const {
      cvText,
      jobTitle,
      jobDescription,
      jobRequirements = [],
      jobTags = [],
    } = params;

    // ── Step 1: Naive Bayes — Spam / Validity Check ─────────
    const nbResult = this.naiveBayes.classify(cvText);
    if (!nbResult.isValid) {
      return this.buildInvalidResult(nbResult.reason, nbResult.confidence);
    }

    // ── Step 2: KNN — Role Detection & Recommendations ──────
    const started = Date.now();
    const version = scoringVersion();
    const local = isLocalScoring(version);
    // A job must never change the quality grade in local scoring.
    const primaryRole = local
      ? this.knn.detectPrimaryRole(cvText)
      : this.knn.detectPrimaryRole(cvText, jobTitle, jobDescription);
    // Rerun with hint
    const knnWithHint = this.knn.findNearestRoles(cvText, 3, primaryRole);

    // ── Step 3: Knowledge-Base Local Analysis ───────────────
    // Use existing analyzeCVLocal as the backbone (it handles all sub-scores)
    let kbResult: ReturnType<typeof analyzeCVLocal>;
    try {
      kbResult = analyzeCVLocal(cvText, primaryRole);
    } catch (err) {
      // If KB also fails (very unusual), return invalid result
      return this.buildInvalidResult(
        (err as Error).message || 'Phân tích CV thất bại.',
        0.1,
      );
    }

    const keywords = [
      ...new Set(
        [...jobRequirements, ...jobTags]
          .map((word) => word.trim())
          .filter(Boolean),
      ),
    ];
    const description = [jobDescription, ...keywords]
      .filter(Boolean)
      .join(' ')
      .trim();
    const jdText = [jobTitle, description].filter(Boolean).join(' ');
    const localFit =
      local && description
        ? classifyLocalFit(
            cvText,
            jdText,
            this.tfidf,
            usesRequirementEvidence(version)
              ? {
                  version,
                  title: jobTitle,
                  description: jobDescription,
                  requirements: jobRequirements,
                  tags: jobTags,
                }
              : undefined,
          )
        : undefined;
    const hasJd = local ? !!localFit : description.length > 0;
    const tfidf =
      !local &&
      (version === 'v1'
        ? jdText.length > 20
        : hasJd && this.tfidf.tokenize(description).length > 0)
        ? this.tfidf.computeCvJdScore(cvText, jdText)
        : null;
    const tfidfSimilarity = localFit?.tfidf ?? tfidf?.similarity ?? null;
    const bm25Result = this.bm25.computeKeywordCoverage(
      cvText,
      local ? [] : keywords,
    );
    const ats = local
      ? null
      : keywordScore(
          keywords.length ? bm25Result.coverageScore : null,
          tfidf?.score ?? null,
        );
    const bd = kbResult.breakdown;
    const matchedSkills = bd.skills.matchedKeywords;
    const skillAnalysis = this.tfidf.classifySkills(cvText, matchedSkills);
    const catScores = {
      skills_match: (100 * bd.skills.score) / bd.skills.maxScore,
      experience: (100 * bd.experience.score) / bd.experience.maxScore,
      education:
        (100 * (bd.education.score + bd.certifications.score)) /
        (bd.education.maxScore + bd.certifications.maxScore),
      format:
        (100 * (bd.presentation.score + bd.softSkills.score)) /
        (bd.presentation.maxScore + bd.softSkills.maxScore),
      keywords: ats ?? 0,
    };

    const estimate = knnWithHint.trainingEstimate ?? null;
    const base =
      version !== 'v1'
        ? roleBase(
            primaryRole,
            catScores,
            ats !== null,
            !local && hasJd ? null : estimate,
          )
        : {
            categoryWeights: null,
            roleScore: kbResult.overallScore,
            knnScore: tfidf ? null : estimate,
            baseScore: Math.round(
              tfidf
                ? kbResult.overallScore * 0.7 +
                    tfidf.score * 0.2 +
                    bm25Result.coverageScore * 0.1
                : estimate === null
                  ? kbResult.overallScore
                  : kbResult.overallScore * 0.8 + estimate * 0.2,
            ),
          };

    // Only explicit legacy versions may contact the optional Python service.
    const [hfAnalysis, fit] = local
      ? [null, undefined]
      : await Promise.all([
          this.huggingFace.analyze(
            cvText,
            description || undefined,
            primaryRole,
            skills.required(description, jobTags),
          ),
          hasJd && fitEnabled()
            ? this.huggingFace.classifyFit(cvText, jdText)
            : undefined,
        ]);
    const semanticScore = hfAnalysis?.semantic_score_100 ?? null;
    const skillMatchScore = hfAnalysis?.skill_match_score ?? null;
    const { finalScore: finalOverall, weights } = blendScore(
      base.baseScore,
      semanticScore,
      skillMatchScore,
    );
    const semanticStatus = local
      ? 'skipped'
      : (hfAnalysis?.semantic_status ?? 'unavailable');
    const nerStatus = local
      ? 'skipped'
      : (hfAnalysis?.ner_status ?? 'unavailable');
    const metadata: ScoringMetadata = {
      role: primaryRole,
      hasJd,
      ...base,
      weights,
      semanticScore,
      skillMatchScore,
      semanticStatus,
      nerStatus,
      fit,
      localFit,
      processing: hfAnalysis?.processing,
      fallbackUsed: [semanticStatus, nerStatus, fit?.status].some(
        (status) => status === 'error' || status === 'unavailable',
      ),
      truncated: hfAnalysis?.processing?.truncated ?? false,
      durationMs: Date.now() - started,
    };
    const expertResult = this.expertSystem.analyze({
      cvText,
      overallScore: finalOverall,
      detectedRoles: kbResult.detectedRoles,
      matchedSkills: localFit?.matchedSkills ?? matchedSkills,
      missingSkills: localFit?.missingSkills ?? bd.skills.missingKeywords,
      jobTitle: local && !localFit ? undefined : jobTitle,
      localFit: local ? (localFit ?? null) : undefined,
    });
    const { grade, label: gradeLabel } = gradeFromScore(finalOverall);
    const categories = this.buildCategories({ catScores, kbResult, bm25Result })
      .filter((category) => category.key !== 'keywords' || ats !== null)
      .map((category) => ({
        ...category,
        score: Math.round(category.score * 100) / 100,
      }));

    // ── Step 11: Compose final result ───────────────────────
    return {
      isValidCv: true,
      scoringVersion: version,
      scoringMetadata: metadata,
      spamReason: '',
      overall: finalOverall,
      grade,
      gradeLabel,

      level_assessment: expertResult.levelAssessment.level,
      level_assessment_reason: expertResult.levelAssessment.reason,

      recommended_roles: knnWithHint.recommendedRoles,

      project_quality: `${expertResult.projectQuality.rating}: ${expertResult.projectQuality.details}`,

      skill_analysis: skillAnalysis,

      strengths: kbResult.strengths,
      improvements: kbResult.improvements,
      review: expertResult.review,

      categories,

      employer_insight: {
        hire_recommendation: expertResult.employerInsight.hire_recommendation,
        interview_focus: expertResult.employerInsight.interview_focus,
        onboarding_risk: expertResult.employerInsight.onboarding_risk,
      },

      analysisSource: 'ai_engine_local',
      confidence: {
        naiveBayes: nbResult.confidence,
        tfidfSimilarity,
        knnPrimaryRole: primaryRole,
        expertSystemConfidence: expertResult.levelAssessment.confidence,
        huggingFace: hfAnalysis
          ? {
              semanticScore: hfAnalysis.semantic_score_100,
              skillMatchScore: hfAnalysis.skill_match_score,
              extractedSkills: hfAnalysis.extracted_skills,
              missingSkills: hfAnalysis.top_missing_skills,
              blendWeight: weights.semantic + weights.skillMatch,
              embeddingModel: hfAnalysis.semantic_model,
              nerModel: hfAnalysis.ner_model,
            }
          : null,
      },
    };
  }

  // ──────────────────────────────────────────────────────────
  // Private helpers
  // ──────────────────────────────────────────────────────────

  private buildInvalidResult(
    reason: string,
    confidence: number,
  ): AiEngineResult {
    return {
      isValidCv: false,
      spamReason: reason,
      overall: 0,
      grade: 'D',
      gradeLabel: 'Không hợp lệ',
      level_assessment: 'Unknown',
      level_assessment_reason: reason,
      recommended_roles: [],
      project_quality: 'Không thể phân tích.',
      skill_analysis: { used_in_projects: [], listed_only: [] },
      strengths: [],
      improvements: [
        'Vui lòng tải lên một bản CV hợp lệ (PDF, DOC hoặc DOCX).',
      ],
      review: reason,
      categories: [],
      employer_insight: {
        hire_recommendation: 'Không phù hợp',
        interview_focus: [],
        onboarding_risk: 'CV không hợp lệ.',
      },
      analysisSource: 'ai_engine_local',
      confidence: {
        naiveBayes: confidence,
        tfidfSimilarity: 0,
        knnPrimaryRole: 'unknown',
        expertSystemConfidence: 0,
        huggingFace: null,
      },
    };
  }

  private buildCategories(params: {
    catScores: Record<string, number>;
    kbResult: ReturnType<typeof analyzeCVLocal>;
    bm25Result: ReturnType<Bm25Service['computeKeywordCoverage']>;
  }): AiEngineCategory[] {
    const { catScores, kbResult, bm25Result } = params;
    const bd = kbResult.breakdown;

    const matchedCount = bd.skills.matchedKeywords.length;
    const missingCount = bd.skills.missingKeywords.length;
    const missingPreview = bd.skills.missingKeywords.slice(0, 4).join(', ');

    return [
      {
        key: 'skills_match',
        label: 'Kỹ năng phù hợp',
        score: catScores.skills_match,
        feedback:
          matchedCount > 0
            ? `Nhận diện được ${matchedCount} kỹ năng phù hợp${missingCount > 0 ? `. Thiếu: ${missingPreview}` : '.'}`
            : 'Chưa nhận diện được kỹ năng phù hợp. Hãy bổ sung từ khóa kỹ thuật.',
        suggestions:
          bd.skills.missingKeywords.length > 0
            ? bd.skills.missingKeywords
                .slice(0, 3)
                .map((k) => `Thêm kỹ năng: ${k}`)
            : ['Duy trì cập nhật kỹ năng mới theo xu hướng thị trường.'],
      },
      {
        key: 'experience',
        label: 'Kinh nghiệm làm việc',
        score: catScores.experience,
        feedback:
          bd.experience.details.length > 0
            ? bd.experience.details.join('. ')
            : 'Kinh nghiệm cần được mô tả chi tiết hơn với số liệu cụ thể.',
        suggestions: [
          'Thêm kết quả đạt được với con số đo lường (%, số lượng user, tốc độ...).',
          'Mô tả rõ vai trò và đóng góp cá nhân trong từng dự án.',
        ],
      },
      {
        key: 'education',
        label: 'Học vấn & Chứng chỉ',
        score: catScores.education,
        feedback:
          bd.education.detected && bd.education.detected !== 'Không phát hiện'
            ? `Phát hiện: ${bd.education.detected}${bd.certifications.found.length > 0 ? '. Chứng chỉ: ' + bd.certifications.found.join(', ') : ''}.`
            : 'Thiếu thông tin học vấn hoặc chứng chỉ chuyên ngành.',
        suggestions:
          bd.certifications.found.length === 0
            ? [
                'Cân nhắc lấy chứng chỉ liên quan (AWS, GCP, Azure, PMP, Scrum...).',
              ]
            : ['Duy trì và cập nhật chứng chỉ theo phiên bản mới nhất.'],
      },
      {
        key: 'format',
        label: 'Định dạng & Trình bày',
        score: catScores.format,
        feedback:
          bd.presentation.sectionsFound.length > 0
            ? `Phát hiện ${bd.presentation.sectionsFound.length} phần chính${bd.presentation.sectionsMissing.length > 0 ? '. Thiếu: ' + bd.presentation.sectionsMissing.join(', ') : ''}. ${bd.softSkills.matchedKeywords.length > 0 ? 'Kỹ năng mềm: ' + bd.softSkills.matchedKeywords.slice(0, 3).join(', ') + '.' : ''}`
            : 'Bố cục CV chưa rõ ràng. Cần chia section rõ ràng hơn.',
        suggestions:
          bd.presentation.sectionsMissing.length > 0
            ? [`Bổ sung phần: ${bd.presentation.sectionsMissing.join(', ')}.`]
            : [
                'Giữ CV trong 1–2 trang, dùng font chuyên nghiệp và căn lề đều.',
              ],
      },
      {
        key: 'keywords',
        label: 'Từ khóa & ATS',
        score: catScores.keywords,
        feedback:
          bm25Result.matchedKeywords.length > 0
            ? `CV chứa ${bm25Result.matchedKeywords.length} từ khóa phù hợp JD${bm25Result.missingKeywords.length > 0 ? `. Thiếu: ${bm25Result.missingKeywords.slice(0, 3).join(', ')}` : ''}.`
            : bm25Result.missingKeywords.length
              ? 'Chưa thấy các từ khóa yêu cầu trong CV.'
              : 'Đánh giá dựa trên từ ngữ trong mô tả công việc.',
        suggestions: [
          'Sử dụng từ khóa đúng như trong JD (không paraphrase).',
          'Bổ sung các thuật ngữ kỹ thuật phổ biến cho vị trí ứng tuyển.',
        ],
      },
    ];
  }
}
