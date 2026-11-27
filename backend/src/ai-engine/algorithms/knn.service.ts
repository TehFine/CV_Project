/**
 * knn.service.ts
 * ─────────────────────────────────────────────────────────────
 * K-Nearest Neighbors (KNN) — Gợi ý vị trí phù hợp nhất cho ứng viên.
 *
 * Thuật toán:
 *   - Mỗi "role" trong ROLE_KNOWLEDGE_BASE được biểu diễn bằng
 *     một keyword bag-of-words vector.
 *   - CV text → bag-of-words vector.
 *   - Tính cosine distance giữa CV vector và từng role vector.
 *   - Trả về K roles có khoảng cách nhỏ nhất (gần nhất).
 *
 * Ứng dụng: thay thế Gemini's "recommended_roles" field.
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';
import {
  ROLE_KNOWLEDGE_BASE,
  SKILL_WEIGHTS,
  ROLE_MAPPING,
  normalizeText,
  normalizeForMatching,
  SKILL_ALT_FORMS,
} from '../../cv-scoring/constants/knowledge-base';
import { findNearestSamples, estimateScoreFromSamples } from '../../cv-scoring/constants/cv-training-samples';

export interface KnnResult {
  recommendedRoles: string[];        // e.g. ["Backend Developer", "DevOps Engineer"]
  roleScores: { role: string; score: number; label: string }[];
  primaryRole: string;               // internal role key (e.g. "backend")
  trainingEstimate?: number | null;  // score estimated from labeled training samples
  nearestSamples?: string[];         // profile descriptions of nearest samples
}

/** Map internal role key → human-readable display name */
const ROLE_DISPLAY_NAMES: Record<string, string> = {
  frontend:   'Frontend Developer',
  backend:    'Backend Developer',
  fullstack:  'Fullstack Developer',
  mobile:     'Mobile Developer',
  data:       'Data Scientist / ML Engineer',
  devops:     'DevOps / Cloud Engineer',
  tester:     'QA / Test Engineer',
  design:     'UI/UX Designer',
  management: 'Project Manager / Scrum Master',
  marketing:  'Digital Marketing Specialist',
  security:   'Cybersecurity Engineer',
  embedded:   'Embedded / Firmware Engineer',
  blockchain: 'Blockchain Developer',
  game:       'Game Developer',
};

@Injectable()
export class KnnService {
  /**
   * Compute a weighted keyword-match score between CV text and a role.
   * Uses the same multi-strategy matching as the existing scoreSkills() logic.
   */
  private computeRoleScore(cvText: string, role: string): number {
    const normalized = normalizeText(cvText);
    const fuzzyNormalized = normalizeForMatching(cvText);
    const keywords = ROLE_KNOWLEDGE_BASE[role] || [];
    const weights = SKILL_WEIGHTS[role] || {};

    let rawScore = 0;
    let maxRaw = 0;

    for (const kw of keywords) {
      const weight = weights[kw] ?? 1;
      maxRaw += weight;

      const kLower = kw.toLowerCase();
      const kFuzzy = normalizeForMatching(kw);
      const altForms = (SKILL_ALT_FORMS as Record<string, string[]>)[kw] || [];

      const exactMatch = normalized.includes(kLower);
      const fuzzyMatch =
        !exactMatch && kFuzzy.length >= 4 && fuzzyNormalized.includes(kFuzzy);
      const synonymMatch =
        !exactMatch &&
        !fuzzyMatch &&
        altForms.some((alt) => {
          const altLower = alt.toLowerCase();
          if (normalized.includes(altLower)) return true;
          const altFuzzy = normalizeForMatching(altLower);
          return altFuzzy.length >= 3 && fuzzyNormalized.includes(altFuzzy);
        });

      if (exactMatch || fuzzyMatch || synonymMatch) {
        rawScore += weight;
      }
    }

    if (maxRaw === 0) return 0;
    // Exponential curve: even partial match gives decent score
    const ratio = rawScore / maxRaw;
    return 1 - Math.exp(-5 * ratio);
  }

  /**
   * Run KNN to find the K nearest roles for a given CV text.
   * @param cvText - Extracted text from CV
   * @param k - Number of roles to recommend (default 3)
   * @param targetRoleHint - Optional detected role to boost in ranking
   */
  findNearestRoles(
    cvText: string,
    k: number = 3,
    targetRoleHint?: string,
  ): KnnResult {
    const roles = Object.keys(ROLE_KNOWLEDGE_BASE).filter(
      (r) => r !== 'soft_skills', // exclude meta-category
    );

    const scored = roles.map((role) => ({
      role,
      score: this.computeRoleScore(cvText, role),
      label: ROLE_DISPLAY_NAMES[role] || role,
    }));

    // Sort descending by score
    scored.sort((a, b) => b.score - a.score);

    // Boost hint role if provided (move to top if score is competitive)
    if (targetRoleHint) {
      const hintIdx = scored.findIndex((s) => s.role === targetRoleHint);
      if (hintIdx > 0 && hintIdx <= k + 1) {
        // Swap hint to first position
        const [hintItem] = scored.splice(hintIdx, 1);
        scored.unshift(hintItem);
      }
    }

    const topK = scored.slice(0, k);
    const primaryRole = topK[0]?.role ?? 'backend';

    // ── Training-data augmentation ────────────────────────────────
    // Extract keywords from CV text for Jaccard matching against labeled samples
    const cvKeywords = normalizeText(cvText)
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const trainingEstimate = estimateScoreFromSamples(cvKeywords, primaryRole, 3);
    const nearestSamples = findNearestSamples(cvKeywords, primaryRole, 2)
      .map((s) => s.profileDescription);

    return {
      recommendedRoles: topK.map((s) => s.label),
      roleScores: topK,
      primaryRole,
      trainingEstimate,
      nearestSamples,
    };
  }

  /**
   * Detect the primary role key from job context or CV text.
   * Uses ROLE_MAPPING for reverse-lookup.
   */
  detectPrimaryRole(
    cvText: string,
    jobTitle?: string,
    jobDescription?: string,
  ): string {
    const contextText = `${jobTitle || ''} ${jobDescription || ''}`.toLowerCase();

    // 1. Try to match from job context first — sort by length DESC to prefer
    //    longer/more-specific keys ("react native developer" > "react native" > "react")
    const sortedMappingKeys = Object.keys(ROLE_MAPPING).sort((a, b) => b.length - a.length);
    for (const key of sortedMappingKeys) {
      if (contextText.includes(key)) {
        const mappedVal = ROLE_MAPPING[key];
        const val = Array.isArray(mappedVal) ? mappedVal[0] : mappedVal;
        if (ROLE_KNOWLEDGE_BASE[val]) return val;
      }
    }

    // 2. Try to match from CV text directly — also check no-space version
    //    to handle decorative PDF fonts like "REACTNATIVEDEVELOPER" (all concatenated)
    const cvLower = cvText.toLowerCase();
    const cvNoSpace = cvLower.replace(/\s+/g, '');
    for (const key of sortedMappingKeys) {
      const mappedVal = ROLE_MAPPING[key];
      const val = Array.isArray(mappedVal) ? mappedVal[0] : mappedVal;
      if (!ROLE_KNOWLEDGE_BASE[val]) continue;

      // Normal match
      if (cvLower.includes(key)) return val;

      // No-space fallback (PDF title bug)
      const keyNoSpace = key.replace(/\s+/g, '');
      if (keyNoSpace.length >= 6 && cvNoSpace.includes(keyNoSpace)) return val;
    }

    // 3. Fall back to CV-based KNN
    const result = this.findNearestRoles(cvText, 1);
    return result.primaryRole;
  }
}
