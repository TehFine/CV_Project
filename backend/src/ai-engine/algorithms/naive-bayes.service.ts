/**
 * naive-bayes.service.ts
 * ─────────────────────────────────────────────────────────────
 * Naive Bayes Classifier — Phân loại tài liệu có phải CV hợp lệ.
 *
 * Thuật toán (Multinomial Naive Bayes):
 *   P(class | doc) ∝ P(class) × ∏ P(word | class)^count(word)
 *   → Log-space: log P(class|doc) = log P(class) + Σ count(w) × log P(w|class)
 *
 * Model được "train" tĩnh từ feature vocabulary đặc trưng của CV
 * (feature engineering từ domain knowledge, không cần external dataset).
 *
 * Ứng dụng: thay thế Gemini's "isValidCV / spam check".
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';

export interface NaiveBayesResult {
  isValid: boolean;
  confidence: number;   // 0..1 probability P(cv | text)
  reason: string;
}

// ──────────────────────────────────────────────────────────────
// Static "model" — log P(word | class) pre-computed from domain
// knowledge. Positive class = CV, Negative class = non-CV.
// Higher positive weight → strong CV signal.
// ──────────────────────────────────────────────────────────────

interface FeatureWeight {
  word: string;
  cvLogProb: number;      // log P(word | CV)
  nonCvLogProb: number;   // log P(word | non-CV)
}

// Laplace-smoothed log-probs derived from domain expertise.
// Values are relative log-likelihoods (not absolute probabilities).
const FEATURE_WEIGHTS: FeatureWeight[] = [
  // ── Strong CV signals ────────────────────────────────────
  { word: 'experience',       cvLogProb: -1.5,  nonCvLogProb: -4.0 },
  { word: 'kinh nghiệm',      cvLogProb: -1.5,  nonCvLogProb: -5.0 },
  { word: 'education',        cvLogProb: -1.6,  nonCvLogProb: -4.2 },
  { word: 'học vấn',          cvLogProb: -1.6,  nonCvLogProb: -5.0 },
  { word: 'skills',           cvLogProb: -1.4,  nonCvLogProb: -3.5 },
  { word: 'kỹ năng',          cvLogProb: -1.4,  nonCvLogProb: -4.8 },
  { word: 'university',       cvLogProb: -2.0,  nonCvLogProb: -4.0 },
  { word: 'đại học',          cvLogProb: -2.0,  nonCvLogProb: -4.5 },
  { word: 'bachelor',         cvLogProb: -2.2,  nonCvLogProb: -5.0 },
  { word: 'summary',          cvLogProb: -2.1,  nonCvLogProb: -3.8 },
  { word: 'objective',        cvLogProb: -2.3,  nonCvLogProb: -3.9 },
  { word: 'mục tiêu',         cvLogProb: -2.3,  nonCvLogProb: -4.5 },
  { word: 'résumé',           cvLogProb: -1.0,  nonCvLogProb: -6.0 },
  { word: 'curriculum vitae', cvLogProb: -1.0,  nonCvLogProb: -6.0 },
  { word: 'sơ yếu lý lịch',   cvLogProb: -1.0,  nonCvLogProb: -6.0 },
  { word: 'intern',           cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'thực tập',         cvLogProb: -2.5,  nonCvLogProb: -5.0 },
  { word: 'fresher',          cvLogProb: -2.4,  nonCvLogProb: -5.5 },
  { word: 'junior',           cvLogProb: -2.4,  nonCvLogProb: -5.0 },
  { word: 'senior',           cvLogProb: -2.4,  nonCvLogProb: -4.8 },
  { word: 'developer',        cvLogProb: -2.0,  nonCvLogProb: -4.0 },
  { word: 'engineer',         cvLogProb: -2.0,  nonCvLogProb: -4.0 },
  { word: 'certificate',      cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'chứng chỉ',        cvLogProb: -2.5,  nonCvLogProb: -5.0 },
  { word: 'project',          cvLogProb: -2.0,  nonCvLogProb: -3.0 },
  { word: 'dự án',            cvLogProb: -2.0,  nonCvLogProb: -4.5 },
  { word: 'javascript',       cvLogProb: -2.5,  nonCvLogProb: -5.5 },
  { word: 'python',           cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'react',            cvLogProb: -2.6,  nonCvLogProb: -5.5 },
  { word: 'node',             cvLogProb: -2.7,  nonCvLogProb: -4.8 },
  { word: 'docker',           cvLogProb: -2.8,  nonCvLogProb: -5.5 },
  { word: 'aws',              cvLogProb: -2.8,  nonCvLogProb: -5.0 },
  { word: 'git',              cvLogProb: -2.5,  nonCvLogProb: -5.0 },
  { word: 'sql',              cvLogProb: -2.6,  nonCvLogProb: -5.0 },
  { word: 'api',              cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'developed',        cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'implemented',      cvLogProb: -2.5,  nonCvLogProb: -4.5 },
  { word: 'phone',            cvLogProb: -2.8,  nonCvLogProb: -3.5 },
  { word: 'email',            cvLogProb: -2.5,  nonCvLogProb: -3.0 },
  { word: 'linkedin',         cvLogProb: -2.5,  nonCvLogProb: -5.5 },
  { word: 'github',           cvLogProb: -2.6,  nonCvLogProb: -5.5 },
  { word: 'gpa',              cvLogProb: -2.8,  nonCvLogProb: -5.0 },

  // ── Anti-CV signals (non-CV documents) ───────────────────
  { word: 'abstract',         cvLogProb: -5.0,  nonCvLogProb: -2.0 },
  { word: 'introduction',     cvLogProb: -4.5,  nonCvLogProb: -2.2 },
  { word: 'conclusion',       cvLogProb: -4.5,  nonCvLogProb: -2.2 },
  { word: 'references',       cvLogProb: -4.0,  nonCvLogProb: -2.5 },
  { word: 'bibliography',     cvLogProb: -5.5,  nonCvLogProb: -1.8 },
  { word: 'chapter',          cvLogProb: -5.0,  nonCvLogProb: -2.0 },
  { word: 'table of contents',cvLogProb: -5.5,  nonCvLogProb: -1.8 },
  { word: 'copyright',        cvLogProb: -5.0,  nonCvLogProb: -2.5 },
  { word: 'doi',              cvLogProb: -5.5,  nonCvLogProb: -2.0 },
  { word: 'journal',          cvLogProb: -5.0,  nonCvLogProb: -2.0 },
  { word: 'publisher',        cvLogProb: -5.5,  nonCvLogProb: -2.0 },
  { word: 'invoice',          cvLogProb: -5.5,  nonCvLogProb: -1.5 },
  { word: 'total amount',     cvLogProb: -5.5,  nonCvLogProb: -1.5 },
  { word: 'payment due',      cvLogProb: -6.0,  nonCvLogProb: -1.5 },
];

// Prior probabilities (assume balanced dataset)
const LOG_PRIOR_CV     = Math.log(0.5);
const LOG_PRIOR_NON_CV = Math.log(0.5);

@Injectable()
export class NaiveBayesService {
  /**
   * Tokenize to unigrams + relevant bigrams (lowercase).
   */
  private tokenize(text: string): string[] {
    const lower = text.toLowerCase().normalize('NFC');
    const tokens = lower
      .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    // Add bigrams for multi-word features
    const bigrams: string[] = [];
    for (let i = 0; i < tokens.length - 1; i++) {
      bigrams.push(`${tokens[i]} ${tokens[i + 1]}`);
    }
    return [...tokens, ...bigrams];
  }

  /**
   * Classify whether the text is a valid CV.
   * Returns NaiveBayesResult with confidence and reason.
   */
  classify(text: string): NaiveBayesResult {
    if (!text || text.trim().length < 100) {
      return {
        isValid: false,
        confidence: 0.02,
        reason: 'Tài liệu quá ngắn (dưới 100 ký tự), không đủ nội dung phân tích.',
      };
    }

    const tokens = this.tokenize(text);
    const tokenSet = new Set(tokens);

    let logScoreCV = LOG_PRIOR_CV;
    let logScoreNonCV = LOG_PRIOR_NON_CV;

    for (const feat of FEATURE_WEIGHTS) {
      // Check presence (binary multinomial, treat repeated = 1 for stability)
      if (tokenSet.has(feat.word)) {
        logScoreCV += feat.cvLogProb;
        logScoreNonCV += feat.nonCvLogProb;
      }
    }

    // Convert log-scores to probabilities via softmax
    const maxScore = Math.max(logScoreCV, logScoreNonCV);
    const expCV = Math.exp(logScoreCV - maxScore);
    const expNonCV = Math.exp(logScoreNonCV - maxScore);
    const probCV = expCV / (expCV + expNonCV);

    const isValid = probCV >= 0.35;
    const confidence = Math.round(probCV * 100) / 100;

    let reason = '';
    if (!isValid) {
      if (probCV < 0.15) {
        reason = 'Tài liệu không có các dấu hiệu đặc trưng của CV (kinh nghiệm, học vấn, kỹ năng).';
      } else {
        reason = 'Tài liệu có thể không phải CV hợp lệ. Vui lòng kiểm tra lại định dạng.';
      }
    }

    return { isValid, confidence, reason };
  }

  /**
   * Quick boolean check — used as a gate before scoring.
   */
  isValidCv(text: string): boolean {
    return this.classify(text).isValid;
  }
}
