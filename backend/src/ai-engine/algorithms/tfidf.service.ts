/**
 * tfidf.service.ts
 * ─────────────────────────────────────────────────────────────
 * TF-IDF (Term Frequency – Inverse Document Frequency) Vectorizer
 * + Cosine Similarity calculator.
 *
 * Thuật toán:
 *   - TF(t, d)  = count(t in d) / total_terms(d)
 *   - IDF(t, D) = log( |D| / (1 + df(t)) )   [smoothed]
 *   - TF-IDF(t, d, D) = TF(t,d) × IDF(t,D)
 *   - CosSim(A, B) = dot(A,B) / (|A| × |B|)
 *
 * Ứng dụng trong NexCV:
 *   1. Đánh giá độ phù hợp giữa CV text và Job Description.
 *   2. Phân loại kỹ năng "dùng thực tế trong dự án" vs "chỉ liệt kê".
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';
import { skills } from '../../cv-scoring/constants/knowledge-base';

export interface TfIdfVector {
  terms: Record<string, number>; // term → tfidf score
  norm: number; // L2 norm (cached for cosine sim)
}

export interface SimilarityResult {
  score: number; // 0..1 cosine similarity
  matchedTerms: string[]; // terms that appeared in both vectors
  coverage: number; // fraction of query terms found in doc
}

// Minimal Vietnamese + English stop-words to prune noise
const STOP_WORDS = new Set([
  // English
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'shall',
  'can',
  'i',
  'me',
  'my',
  'we',
  'our',
  'you',
  'your',
  'he',
  'she',
  'it',
  'they',
  'them',
  'this',
  'that',
  'these',
  'those',
  'from',
  'by',
  'as',
  'into',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'up',
  'down',
  'out',
  'off',
  'about',
  'than',
  'more',
  'most',
  'other',
  'some',
  'such',
  'no',
  'nor',
  'not',
  'only',
  'own',
  'same',
  // Vietnamese common particles
  'và',
  'của',
  'là',
  'có',
  'được',
  'cho',
  'các',
  'để',
  'trong',
  'với',
  'về',
  'hay',
  'một',
  'những',
  'này',
  'đó',
  'tôi',
  'bạn',
  'chúng',
  'họ',
  'cũng',
  'đã',
  'sẽ',
  'như',
  'thì',
  'khi',
  'nên',
  'nếu',
  'vì',
  'từ',
  'tại',
  'lên',
  'xuống',
  'ra',
  'vào',
]);

@Injectable()
export class TfIdfService {
  /**
   * Tokenize raw text into normalized, filtered tokens.
   * Handles multi-word tech terms (e.g. "node.js", "spring boot").
   */
  tokenize(text: string): string[] {
    const lower = text.toLowerCase().normalize('NFC');

    // Extract tech multi-word tokens first (order matters)
    const techPatterns = [
      /node\.js/g,
      /vue\.js/g,
      /react\.js/g,
      /next\.js/g,
      /nuxt\.js/g,
      /spring\s+boot/g,
      /machine\s+learning/g,
      /deep\s+learning/g,
      /natural\s+language/g,
      /computer\s+vision/g,
      /data\s+science/g,
      /ci\/cd/g,
      /rest\s+api/g,
      /micro\s*services/g,
      /design\s+system/g,
      /unit\s+test/g,
      /object[\s-]oriented/g,
      /version\s+control/g,
    ];

    let processed = lower;
    const multiWordMap = Object.create(null) as Record<string, string>;
    let idx = 0;
    for (const pat of techPatterns) {
      processed = processed.replace(pat, (match) => {
        const key = `__mw_${idx++}__`;
        multiWordMap[key] = match.replace(/\s+/g, '_');
        return key;
      });
    }

    // Tokenize on word boundaries + restore multi-word tokens
    const tokens = processed
      .replace(/[^a-z0-9_.#@\u00C0-\u024F\u1E00-\u1EFF\s]/g, ' ')
      .split(/\s+/)
      .map((t) => t.replace(/\.+$/, ''))
      .map((t) => multiWordMap[t] || t)
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

    return tokens;
  }

  /**
   * Compute TF (term frequency) for a single document.
   */
  computeTf(tokens: string[]): Record<string, number> {
    const counts = Object.create(null) as Record<string, number>;
    for (const t of tokens) counts[t] = (counts[t] || 0) + 1;
    const total = tokens.length || 1;
    const tf = Object.create(null) as Record<string, number>;
    for (const [t, c] of Object.entries(counts)) tf[t] = c / total;
    return tf;
  }

  /**
   * Build IDF from a small corpus of documents.
   * Uses smoothed IDF: log((N + 1) / (df + 1)) + 1
   */
  computeIdf(corpus: string[][]): Record<string, number> {
    const N = corpus.length;
    const df = Object.create(null) as Record<string, number>;
    for (const tokens of corpus) {
      const unique = new Set(tokens);
      for (const t of unique) df[t] = (df[t] || 0) + 1;
    }
    const idf = Object.create(null) as Record<string, number>;
    for (const [t, d] of Object.entries(df)) {
      idf[t] = Math.log((N + 1) / (d + 1)) + 1;
    }
    return idf;
  }

  /**
   * Build a TF-IDF vector for a document given pre-computed IDF.
   */
  buildVector(tokens: string[], idf: Record<string, number>): TfIdfVector {
    const tf = this.computeTf(tokens);
    const terms = Object.create(null) as Record<string, number>;
    let normSq = 0;
    for (const [t, tfVal] of Object.entries(tf)) {
      const idfVal = idf[t] ?? Math.log(2 / 1) + 1; // unseen → moderate IDF
      const score = tfVal * idfVal;
      terms[t] = score;
      normSq += score * score;
    }
    return { terms, norm: Math.sqrt(normSq) };
  }

  /**
   * Compute cosine similarity between two TF-IDF vectors.
   * Returns SimilarityResult with matched terms.
   */
  cosineSimilarity(vecA: TfIdfVector, vecB: TfIdfVector): SimilarityResult {
    if (vecA.norm === 0 || vecB.norm === 0) {
      return { score: 0, matchedTerms: [], coverage: 0 };
    }

    let dot = 0;
    const matchedTerms: string[] = [];
    const queryTerms = Object.keys(vecA.terms);

    for (const [t, scoreA] of Object.entries(vecA.terms)) {
      const scoreB = vecB.terms[t];
      if (scoreB !== undefined) {
        dot += scoreA * scoreB;
        matchedTerms.push(t);
      }
    }

    const cosine = dot / (vecA.norm * vecB.norm);
    const coverage =
      queryTerms.length > 0 ? matchedTerms.length / queryTerms.length : 0;

    return {
      score: Math.min(1, Math.max(0, cosine)),
      matchedTerms,
      coverage,
    };
  }

  /**
   * High-level helper: compute similarity between two raw text strings.
   * Uses a simple two-document corpus for IDF (the two texts themselves).
   */
  computeTextSimilarity(textA: string, textB: string): SimilarityResult {
    const tokensA = this.tokenize(textA);
    const tokensB = this.tokenize(textB);

    if (tokensA.length === 0 || tokensB.length === 0) {
      return { score: 0, matchedTerms: [], coverage: 0 };
    }

    // Build IDF from both docs as a minimal corpus
    const idf = this.computeIdf([tokensA, tokensB]);
    const vecA = this.buildVector(tokensA, idf);
    const vecB = this.buildVector(tokensB, idf);

    return this.cosineSimilarity(vecA, vecB);
  }

  /**
   * Compute CV–JD similarity score (0–100 scale).
   * Combined: 60% cosine similarity + 40% coverage ratio.
   */
  computeCvJdScore(
    cvText: string,
    jdText: string,
  ): {
    score: number; // 0–100
    similarity: number; // raw cosine 0–1
    coverage: number; // fraction of JD terms in CV
    matchedTerms: string[];
  } {
    const result = this.computeTextSimilarity(jdText, cvText);
    // Blend cosine + coverage for more robust matching
    const blended = result.score * 0.6 + result.coverage * 0.4;
    return {
      score: Math.round(blended * 100),
      similarity: result.score,
      coverage: result.coverage,
      matchedTerms: result.matchedTerms,
    };
  }

  /**
   * Classify skills as "used in projects" vs "listed only".
   *
   * Strategy:
   *   - Extract skills found in the entire CV text.
   *   - Then look for each skill in "project" / "experience" subsections.
   *   - If a skill appears in a project/exp section → used_in_projects.
   *   - If only in skills section → listed_only.
   */
  classifySkills(
    cvText: string,
    candidateSkills: string[],
  ): { used_in_projects: string[]; listed_only: string[] } {
    // Heuristically extract "experience / project" block
    const projectSectionRegex =
      /(?:experience|work experience|kinh nghiệm|dự án|project[s]?|employment)([\s\S]*?)(?:education|skills|kỹ năng|chứng chỉ|certification|$)/gi;
    const projectText = Array.from(
      cvText.matchAll(projectSectionRegex),
      (m) => m[1],
    )
      .join(' ')
      .toLowerCase();

    const used_in_projects: string[] = [];
    const listed_only: string[] = [];

    const used = skills.extract(projectText);
    for (const skill of candidateSkills) {
      const kw = skill.toLowerCase().trim();
      const name = skills.canonicalize(kw);
      const inProject = name ? used.has(name) : projectText.includes(kw);

      if (inProject) {
        used_in_projects.push(skill);
      } else {
        listed_only.push(skill);
      }
    }

    return { used_in_projects, listed_only };
  }
}
