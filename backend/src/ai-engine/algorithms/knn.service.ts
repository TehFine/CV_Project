/** Rank roles by skill coverage and estimate scores from nearby labelled CVs. */
import { Injectable } from '@nestjs/common';
import {
  ROLE_KNOWLEDGE_BASE,
  skills,
  ROLE_MAPPING,
  normalizeText,
} from '../../cv-scoring/constants/knowledge-base';
import {
  findNearestSamples,
  estimateScoreFromSamples,
} from '../../cv-scoring/constants/cv-training-samples';

export interface KnnResult {
  recommendedRoles: string[]; // e.g. ["Backend Developer", "DevOps Engineer"]
  roleScores: { role: string; score: number; label: string }[];
  primaryRole: string; // internal role key (e.g. "backend")
  trainingEstimate?: number | null; // score estimated from labeled training samples
  nearestSamples?: string[]; // profile descriptions of nearest samples
}

/** Map internal role key → human-readable display name */
const ROLE_DISPLAY_NAMES: Record<string, string> = {
  frontend: 'Frontend Developer',
  backend: 'Backend Developer',
  fullstack: 'Fullstack Developer',
  mobile: 'Mobile Developer',
  data: 'Data Scientist / ML Engineer',
  devops: 'DevOps / Cloud Engineer',
  tester: 'QA / Test Engineer',
  design: 'UI/UX Designer',
  management: 'Project Manager / Scrum Master',
  marketing: 'Digital Marketing Specialist',
  security: 'Cybersecurity Engineer',
  embedded: 'Embedded / Firmware Engineer',
  blockchain: 'Blockchain Developer',
  game: 'Game Developer',
};

@Injectable()
export class KnnService {
  private computeRoleScore(found: Set<string>, role: string): number {
    let rawScore = 0;
    let maxRaw = 0;
    for (const [keyword, weight] of skills.forRoles([role])) {
      maxRaw += weight;
      if (found.has(keyword)) rawScore += weight;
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

    const found = skills.extract(cvText);
    const scored = roles.map((role) => ({
      role,
      score: this.computeRoleScore(found, role),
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
    const primaryRole = topK[0]?.score ? topK[0].role : 'unknown';

    // ── Training-data augmentation ────────────────────────────────
    // Extract keywords from CV text for Jaccard matching against labeled samples
    const cvKeywords = normalizeText(cvText)
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const trainingEstimate = estimateScoreFromSamples(
      cvKeywords,
      targetRoleHint || primaryRole,
      3,
    );
    const nearestSamples = findNearestSamples(
      cvKeywords,
      targetRoleHint || primaryRole,
      2,
    ).map((s) => s.profileDescription);

    return {
      recommendedRoles: topK.filter((s) => s.score > 0).map((s) => s.label),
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
    const keys = Object.keys(ROLE_MAPPING).sort((a, b) => b.length - a.length);
    // Resolve the title before incidental technology names in the description.
    for (const text of [
      jobTitle,
      jobDescription,
      cvText.split('\n').slice(0, 3).join('\n'),
      cvText,
    ]) {
      if (!text) continue;
      const lower = text.toLowerCase().normalize('NFC');
      const explicit = lower.match(
        /\b(full[- ]?stack|front[- ]?end|back[- ]?end|mobile|devops|cybersecurity|security|tester)\b/,
      );
      if (explicit)
        return explicit[1]
          .replace(/[- ]/g, '')
          .replace('cybersecurity', 'security');
      for (const key of keys) {
        const bounded = new RegExp(
          '(?:^|[^\\p{L}\\d])' + key + '(?![\\p{L}\\d])',
          'u',
        );
        if (!bounded.test(lower)) continue;
        const mapped = ROLE_MAPPING[key];
        return Array.isArray(mapped) ? 'fullstack' : mapped;
      }
    }
    return this.findNearestRoles(cvText, 1).primaryRole;
  }
}
