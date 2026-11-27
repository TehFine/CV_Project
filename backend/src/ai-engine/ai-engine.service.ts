/**
 * ai-engine.service.ts
 * ─────────────────────────────────────────────────────────────
 * AI Engine Orchestrator — Điều phối tất cả thuật toán AI local.
 *
 * Thay thế hoàn toàn Gemini API cho module cv-scoring.
 * Output format tương thích 100% với format Gemini cũ → frontend
 * không cần thay đổi gì.
 *
 * Pipeline:
 *   1. Naive Bayes   → isValidCv check
 *   2. TF-IDF        → cv-jd similarity + skill classification
 *   3. KNN           → role detection + recommended_roles
 *   4. BM25          → keyword/ATS coverage score
 *   5. Expert System → level, project_quality, employer_insight, review
 *   6. Weighted Scoring → overall score + grade + categories
 *   7. HuggingFace   → semantic similarity + NER skill extraction (optional)
 *      └→ Blend thêm 20-30% nếu Python sidecar đang chạy
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';
import { TfIdfService } from './algorithms/tfidf.service';
import { NaiveBayesService } from './algorithms/naive-bayes.service';
import { KnnService } from './algorithms/knn.service';
import { Bm25Service } from './algorithms/bm25.service';
import { ExpertSystemService } from './algorithms/expert-system.service';
import { HuggingFaceService } from './algorithms/huggingface.service';
import {
  analyzeCVLocal,
  INDUSTRY_WEIGHT_CONFIG,
  normalizeText,
} from '../cv-scoring/constants/knowledge-base';

// ──────────────────────────────────────────────────────────────
// Output types (compatible with legacy Gemini format)
// ──────────────────────────────────────────────────────────────

export interface AiEngineCategory {
  key: string;
  label: string;
  score: number;
  feedback: string;
  suggestions: string[];
}

export interface AiEngineResult {
  // Core
  isValidCv: boolean;
  spamReason: string;
  overall: number;        // 0–100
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
    tfidfSimilarity: number;
    knnPrimaryRole: string;
    expertSystemConfidence: number;
    // HuggingFace sidecar (optional — null nếu sidecar không chạy)
    huggingFace: {
      semanticScore: number;
      skillMatchScore: number;
      extractedSkills: string[];
      missingSkills: string[];
      blendWeight: number;
      embeddingModel: string;
      nerModel: string;
    } | null;
  };
}

// ──────────────────────────────────────────────────────────────
// Industry-aware category weights
// ──────────────────────────────────────────────────────────────

interface CategoryWeights {
  skills_match: number;
  experience: number;
  education: number;
  format: number;
  keywords: number;
}

const DEFAULT_WEIGHTS: CategoryWeights = {
  skills_match: 35,
  experience:   30,
  education:    15,
  format:        10,
  keywords:      10,
};

// Role-specific weight overrides
const ROLE_WEIGHTS: Record<string, Partial<CategoryWeights>> = {
  backend:    { skills_match: 38, experience: 32, education: 15, format: 7, keywords: 8 },
  frontend:   { skills_match: 36, experience: 30, education: 14, format: 10, keywords: 10 },
  fullstack:  { skills_match: 35, experience: 32, education: 13, format: 10, keywords: 10 },
  data:       { skills_match: 32, experience: 28, education: 25, format: 7, keywords: 8 },
  devops:     { skills_match: 40, experience: 32, education: 12, format: 8, keywords: 8 },
  mobile:     { skills_match: 37, experience: 30, education: 15, format: 10, keywords: 8 },
  tester:     { skills_match: 35, experience: 30, education: 15, format: 10, keywords: 10 },
  security:   { skills_match: 40, experience: 30, education: 15, format: 7, keywords: 8 },
};

function getWeights(role: string): CategoryWeights {
  return { ...DEFAULT_WEIGHTS, ...(ROLE_WEIGHTS[role] ?? {}) };
}

function gradeFromScore(score: number): { grade: 'A' | 'B' | 'C' | 'D'; label: string } {
  if (score >= 80) return { grade: 'A', label: 'Tốt' };
  if (score >= 65) return { grade: 'B', label: 'Khá' };
  if (score >= 50) return { grade: 'C', label: 'Trung bình' };
  return { grade: 'D', label: 'Yếu' };
}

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
    const { cvText, jobTitle, jobDescription, jobRequirements = [], jobTags = [] } = params;

    // ── Step 1: Naive Bayes — Spam / Validity Check ─────────
    const nbResult = this.naiveBayes.classify(cvText);
    if (!nbResult.isValid) {
      return this.buildInvalidResult(nbResult.reason, nbResult.confidence);
    }

    // ── Step 2: KNN — Role Detection & Recommendations ──────
    const knnResult = this.knn.findNearestRoles(cvText, 3, undefined);
    const primaryRole = this.knn.detectPrimaryRole(cvText, jobTitle, jobDescription);
    // Rerun with hint
    const knnWithHint = this.knn.findNearestRoles(cvText, 3, primaryRole);

    // ── Step 3: Knowledge-Base Local Analysis ───────────────
    // Use existing analyzeCVLocal as the backbone (it handles all sub-scores)
    let kbResult;
    try {
      kbResult = analyzeCVLocal(cvText, primaryRole);
    } catch (err) {
      // If KB also fails (very unusual), return invalid result
      return this.buildInvalidResult(
        (err as Error).message || 'Phân tích CV thất bại.',
        0.1,
      );
    }

    // ── Step 4: TF-IDF — CV–JD Similarity ──────────────────
    const jdText = [jobTitle, jobDescription, ...jobRequirements, ...jobTags]
      .filter(Boolean)
      .join(' ');

    let tfidfScore = 50; // default if no JD provided
    let tfidfSimilarity = 0.5;
    let tfidfMatchedTerms: string[] = [];

    if (jdText.trim().length > 20) {
      const tfidfResult = this.tfidf.computeCvJdScore(cvText, jdText);
      tfidfScore = tfidfResult.score;
      tfidfSimilarity = tfidfResult.similarity;
      tfidfMatchedTerms = tfidfResult.matchedTerms;
    }

    // ── Step 5: BM25 — Keyword / ATS Coverage ───────────────
    const allKeywords = [...new Set([...jobRequirements, ...jobTags])].filter(Boolean);
    const bm25Result = this.bm25.computeKeywordCoverage(cvText, allKeywords);

    // ── Step 6: Skill Classification (TF-IDF based) ─────────
    const matchedSkills = kbResult.breakdown.skills.matchedKeywords;
    const skillAnalysis = this.tfidf.classifySkills(cvText, matchedSkills);

    // ── Step 7: Expert System — Level, Project, Insight ─────
    const expertResult = this.expertSystem.analyze({
      cvText,
      overallScore: kbResult.overallScore,
      detectedRoles: kbResult.detectedRoles,
      matchedSkills,
      missingSkills: kbResult.breakdown.skills.missingKeywords,
      jobTitle,
    });

    // ── Step 8: Weighted Scoring ─────────────────────────────
    const weights = getWeights(primaryRole);
    const industryConfig = INDUSTRY_WEIGHT_CONFIG[primaryRole];

    // Category raw scores (0–100)
    const catScores = this.computeCategoryScores({
      kbResult,
      tfidfScore,
      bm25Coverage: bm25Result.coverageScore,
      weights,
      primaryRole,
    });

    // Blend KB overall with TF-IDF similarity for final score
    // With JD:    70% KB + 20% TF-IDF + 10% BM25
    // Without JD: 80% KB + 20% training-sample estimate (if available)
    const hasJd = jdText.trim().length > 20;
    let overall: number;
    if (hasJd) {
      overall = Math.round(
        kbResult.overallScore * 0.7 +
        tfidfScore * 0.2 +
        bm25Result.coverageScore * 0.1,
      );
    } else {
      // Blend with KNN training estimate when available
      const trainingEst = knnWithHint.trainingEstimate;
      if (trainingEst !== null && trainingEst !== undefined) {
        overall = Math.round(kbResult.overallScore * 0.8 + trainingEst * 0.2);
      } else {
        overall = kbResult.overallScore;
      }
    }
    overall = Math.min(100, Math.max(0, overall));

    // ── Step 9: HuggingFace Sidecar (optional) ───────────────
    // Gọi Python sidecar async — nếu không chạy sẽ trả null (graceful fallback)
    // Chỉ truyền jdText cho HF nếu có jobDescription thực sự (không phải chỉ title)
    const realJdText = [jobDescription, ...(jobRequirements || []), ...(jobTags || [])]
      .filter(Boolean)
      .join(' ');
    const jdForHF = realJdText.trim().length > 50 ? realJdText : undefined;
    const hfAnalysis = await this.huggingFace.analyze(cvText, jdForHF, primaryRole);

    // Blend HF score vào overall nếu sidecar available
    const hfBlend = this.huggingFace.blendScore(overall, hfAnalysis);
    const finalOverall = hfBlend.finalScore;

    const { grade, label: gradeLabel } = gradeFromScore(finalOverall);

    // ── Step 10: Build categories for frontend ───────────────
    const categories = this.buildCategories({
      catScores,
      kbResult,
      bm25Result,
      industryConfig,
    });

    // ── Step 11: Compose final result ───────────────────────
    return {
      isValidCv: true,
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
              blendWeight: hfBlend.blendDetails?.hfWeight ?? 0,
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

  private buildInvalidResult(reason: string, confidence: number): AiEngineResult {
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
      improvements: ['Vui lòng tải lên một bản CV hợp lệ (PDF/DOCX).'],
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

  private computeCategoryScores(params: {
    kbResult: ReturnType<typeof analyzeCVLocal>;
    tfidfScore: number;
    bm25Coverage: number;
    weights: CategoryWeights;
    primaryRole: string;
  }): Record<string, number> {
    const { kbResult, tfidfScore, bm25Coverage } = params;
    const bd = kbResult.breakdown;

    // Normalize KB sub-scores to 0–100
    const skillsScore100 = Math.round((bd.skills.score / (bd.skills.maxScore || 45)) * 100);
    const expScore100    = Math.round((bd.experience.score / (bd.experience.maxScore || 25)) * 100);
    const eduScore100    = Math.round(
      ((bd.education.score + bd.certifications.score) /
        ((bd.education.maxScore || 10) + (bd.certifications.maxScore || 10))) * 100,
    );
    const formatScore100 = Math.round(
      ((bd.presentation.score + bd.softSkills.score) /
        ((bd.presentation.maxScore || 5) + (bd.softSkills.maxScore || 5))) * 100,
    );

    // Blend keywords: 60% BM25 + 40% TF-IDF
    const keywordsScore = Math.round(bm25Coverage * 0.6 + tfidfScore * 0.4);

    return {
      skills_match: skillsScore100,
      experience:   expScore100,
      education:    eduScore100,
      format:       formatScore100,
      keywords:     keywordsScore,
    };
  }

  private buildCategories(params: {
    catScores: Record<string, number>;
    kbResult: ReturnType<typeof analyzeCVLocal>;
    bm25Result: ReturnType<Bm25Service['computeKeywordCoverage']>;
    industryConfig?: { priority: string[]; secondary: string[]; description: string };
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
            ? bd.skills.missingKeywords.slice(0, 3).map((k) => `Thêm kỹ năng: ${k}`)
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
            ? ['Cân nhắc lấy chứng chỉ liên quan (AWS, GCP, Azure, PMP, Scrum...).']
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
            : ['Giữ CV trong 1–2 trang, dùng font chuyên nghiệp và căn lề đều.'],
      },
      {
        key: 'keywords',
        label: 'Từ khóa & ATS',
        score: catScores.keywords,
        feedback:
          bm25Result.matchedKeywords.length > 0
            ? `CV chứa ${bm25Result.matchedKeywords.length} từ khóa phù hợp JD${bm25Result.missingKeywords.length > 0 ? `. Thiếu: ${bm25Result.missingKeywords.slice(0, 3).join(', ')}` : ''}.`
            : 'CV thiếu nhiều từ khóa quan trọng từ JD. Hệ thống ATS có thể lọc ra CV này.',
        suggestions: [
          'Sử dụng từ khóa đúng như trong JD (không paraphrase).',
          'Bổ sung các thuật ngữ kỹ thuật phổ biến cho vị trí ứng tuyển.',
        ],
      },
    ];
  }
}
