/**
 * bm25.service.ts
 * ─────────────────────────────────────────────────────────────
 * BM25 (Best Match 25) — Probabilistic Relevance Ranking.
 *
 * Thuật toán:
 *   BM25(d, q) = Σ IDF(qi) × [ tf(qi,d)×(k1+1) / (tf(qi,d) + k1×(1-b+b×|d|/avgdl)) ]
 *
 *   Params:
 *     k1 = 1.5  (term frequency saturation)
 *     b  = 0.75 (document length normalization)
 *
 * Ứng dụng:
 *   1. Rank job descriptions theo mức độ phù hợp với CV (Job Matching).
 *   2. Tính keyword coverage score (thay thế một phần TF-IDF cho ATS score).
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';

export interface BM25Document {
  id: string;
  text: string;
  metadata?: Record<string, any>;
}

export interface BM25Result {
  id: string;
  score: number;        // raw BM25 score
  normalizedScore: number; // 0–100 normalized
  metadata?: Record<string, any>;
}

export interface BM25KeywordCoverage {
  coverageScore: number;   // 0–100
  matchedKeywords: string[];
  missingKeywords: string[];
  bm25Score: number;
}

// Stop words minimal set
const STOP_WORDS = new Set([
  'a','an','the','and','or','in','on','at','to','for','of','with',
  'is','are','was','were','be','have','has','do','does','this','that',
  'và','của','là','có','được','cho','các','để','trong','với','về',
]);

@Injectable()
export class Bm25Service {
  private readonly k1 = 1.5;
  private readonly b = 0.75;

  /** Tokenize text to lowercase tokens */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .normalize('NFC')
      .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF#+.\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  }

  /**
   * Build an in-memory BM25 index from a list of documents.
   * Returns a closure with a `search(query)` function.
   */
  buildIndex(docs: BM25Document[]): {
    search: (query: string, topK?: number) => BM25Result[];
  } {
    const tokenizedDocs = docs.map((d) => this.tokenize(d.text));
    const N = docs.length;
    const avgdl =
      tokenizedDocs.reduce((sum, t) => sum + t.length, 0) / (N || 1);

    // Build document frequency map
    const df: Record<string, number> = {};
    for (const tokens of tokenizedDocs) {
      const unique = new Set(tokens);
      for (const t of unique) df[t] = (df[t] || 0) + 1;
    }

    // IDF with BM25 formula: log((N - df + 0.5) / (df + 0.5) + 1)
    const idf = (term: string): number => {
      const d = df[term] ?? 0;
      return Math.log((N - d + 0.5) / (d + 0.5) + 1);
    };

    const search = (query: string, topK = 10): BM25Result[] => {
      const queryTokens = this.tokenize(query);
      if (queryTokens.length === 0) return [];

      const scores: number[] = new Array(N).fill(0);

      for (const qt of queryTokens) {
        const idfVal = idf(qt);
        for (let i = 0; i < N; i++) {
          const tokens = tokenizedDocs[i];
          const dl = tokens.length;
          const tf = tokens.filter((t) => t === qt).length;
          if (tf === 0) continue;
          const numerator = tf * (this.k1 + 1);
          const denominator =
            tf + this.k1 * (1 - this.b + this.b * (dl / avgdl));
          scores[i] += idfVal * (numerator / denominator);
        }
      }

      // Find max for normalization
      const maxScore = Math.max(...scores, 1);

      return scores
        .map((score, i) => ({
          id: docs[i].id,
          score,
          normalizedScore: Math.round((score / maxScore) * 100),
          metadata: docs[i].metadata,
        }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
    };

    return { search };
  }

  /**
   * Compute keyword coverage of CV text against a list of required keywords
   * (from JD requirements + tags). Used for the "keywords / ATS" category score.
   *
   * Returns a BM25-weighted coverage score (0–100) along with matched/missing
   * keyword lists for detailed feedback.
   */
  computeKeywordCoverage(
    cvText: string,
    keywords: string[],
  ): BM25KeywordCoverage {
    if (keywords.length === 0) {
      return {
        coverageScore: 50,
        matchedKeywords: [],
        missingKeywords: [],
        bm25Score: 0,
      };
    }

    const cvTokens = this.tokenize(cvText);
    const cvTokenSet = new Set(cvTokens);
    const cvFuzzy = cvText.toLowerCase().replace(/[-._\s]+/g, '');

    const matchedKeywords: string[] = [];
    const missingKeywords: string[] = [];
    let weightedMatches = 0;
    let totalWeight = 0;

    for (const kw of keywords) {
      const kLower = kw.toLowerCase().trim();
      const kFuzzy = kLower.replace(/[-._\s]+/g, '');
      const kwTokens = this.tokenize(kw);
      const weight = kwTokens.length > 1 ? 2 : 1; // multi-word keywords weight more
      totalWeight += weight;

      // Check exact token match or fuzzy match
      const exactMatch = kwTokens.every((t) => cvTokenSet.has(t));
      const phraseMatch = !exactMatch && cvText.toLowerCase().includes(kLower);
      const fuzzyMatch =
        !exactMatch &&
        !phraseMatch &&
        kFuzzy.length >= 4 &&
        cvFuzzy.includes(kFuzzy);

      if (exactMatch || phraseMatch || fuzzyMatch) {
        matchedKeywords.push(kw);
        weightedMatches += weight;
      } else {
        missingKeywords.push(kw);
      }
    }

    const rawRatio = totalWeight > 0 ? weightedMatches / totalWeight : 0;
    // Exponential curve: matching 50% keywords → ~92% score
    const effectiveRatio = 1 - Math.exp(-4 * rawRatio);
    const coverageScore = Math.round(effectiveRatio * 100);

    // Also compute a simple BM25 score for reference
    const index = this.buildIndex([{ id: 'cv', text: cvText }]);
    const bm25Result = index.search(keywords.join(' '), 1);
    const bm25Score = bm25Result[0]?.score ?? 0;

    return { coverageScore, matchedKeywords, missingKeywords, bm25Score };
  }
}
