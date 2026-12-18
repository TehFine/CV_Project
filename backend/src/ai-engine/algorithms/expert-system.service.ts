/**
 * expert-system.service.ts
 * ─────────────────────────────────────────────────────────────
 * Rule-Based Expert System — Hệ thống chuyên gia dựa trên luật.
 *
 * Chức năng:
 *   1. Xác định Level thực tế (Intern/Fresher/Junior/Mid/Senior/Lead)
 *      dựa trên heuristics từ nội dung CV (không chỉ số năm).
 *   2. Sinh "employer_insight" (hire_recommendation, interview_focus, onboarding_risk).
 *   3. Sinh bản nhận xét tổng quan (review text) dựa trên template + score.
 *   4. Phân loại Project Quality (độ phức tạp dự án).
 *
 * Kiến trúc:
 *   - Production Rules: IF <conditions> THEN <conclusion> với confidence score.
 *   - Forward Chaining: match facts → fire rules → derive conclusions.
 * ─────────────────────────────────────────────────────────────
 */
import { Injectable } from '@nestjs/common';
import { skillNames } from './fit-v4/explanation';
import type { LocalFit } from '../scoring/scoring.types';
import {
  POSITIVE_IMPACT_PHRASES,
  normalizeText,
  extractYearsOfExperience,
} from '../../cv-scoring/constants/knowledge-base';

function toVerify(fit?: LocalFit | null) {
  return fit?.requirements?.filter(
    (r) =>
      r.priority === 'required' && r.status !== 'direct' && r.status !== 'met',
  );
}

// ──────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────

export type ExperienceLevel =
  | 'Intern'
  | 'Fresher'
  | 'Junior'
  | 'Middle'
  | 'Senior'
  | 'Lead';
export type HireRecommendation =
  | 'Chưa có mô tả công việc'
  | 'Nên mời phỏng vấn'
  | 'Cân nhắc'
  | 'Không phù hợp';

export interface LevelAssessment {
  level: ExperienceLevel;
  reason: string;
  confidence: number; // 0..1
}

export interface ProjectQuality {
  rating: 'Xuất sắc' | 'Tốt' | 'Trung bình' | 'Yếu';
  details: string;
  complexityScore: number; // 0..10
}

export interface EmployerInsight {
  hire_recommendation: HireRecommendation;
  interview_focus: string[];
  onboarding_risk: string;
}

export interface ExpertSystemResult {
  levelAssessment: LevelAssessment;
  projectQuality: ProjectQuality;
  employerInsight: EmployerInsight;
  review: string;
}

// ──────────────────────────────────────────────────────────────
// Rule definitions
// ──────────────────────────────────────────────────────────────

interface Rule {
  id: string;
  condition: (facts: Facts) => boolean;
  conclusion: Partial<Facts>;
  priority: number; // higher = fired first
}

interface Facts {
  cvText: string;
  normalized: string;
  years: number;
  hasLeadTitle: boolean;
  hasSeniorTitle: boolean;
  hasMidTitle: boolean;
  hasJuniorTitle: boolean;
  hasInternTitle: boolean;
  hasArchitectKeyword: boolean;
  hasMicroservices: boolean;
  hasDistributed: boolean;
  hasSystemDesign: boolean;
  hasTeamLead: boolean;
  hasMetrics: boolean; // quantified impact
  hasComplexProject: boolean;
  hasSimpleProject: boolean;
  hasOnlyListedSkills: boolean;
  level?: ExperienceLevel;
  levelReason?: string;
  levelConfidence?: number;
}

// Complexity patterns for project quality
const COMPLEXITY_PATTERNS = {
  high: [
    /\b(microservices|distributed system|kubernetes|k8s|event[-\s]driven|message\s*queue|kafka|rabbitmq)\b/i,
    /\b(million\s+users?|high\s+availability|99\.?\d*%\s*uptime|load\s*balanc|cdn)\b/i,
    /\b(architect|system\s+design|designed\s+from\s+scratch|tech\s+lead|principal)\b/i,
    /\b(ml\s+model|machine\s+learning\s+pipeline|data\s+warehouse|etl\s+pipeline)\b/i,
  ],
  medium: [
    /\b(rest\s*api|graphql|postgresql|mongodb|redis|docker|ci\/cd|unit\s+test)\b/i,
    /\b(\d{1,3}k\s+users?|team\s+of\s+\d|collaborated\s+with|sprint\s+planning)\b/i,
    /\b(web\s+application|mobile\s+app|e-?commerce|dashboard|cms|erp|crm)\b/i,
  ],
  low: [
    /\b(todo\s+app|calculator|personal\s+project|clone|tutorial|demo|sample)\b/i,
    /\b(simple|basic|small\s+project|assignment|homework|bootcamp\s+project)\b/i,
  ],
};

@Injectable()
export class ExpertSystemService {
  /**
   * Extract facts from CV text to feed into the rule engine.
   */
  private extractFacts(cvText: string): Facts {
    const normalized = normalizeText(cvText);
    const years = extractYearsOfExperience(cvText);

    return {
      cvText,
      normalized,
      years,
      hasLeadTitle:
        /\b(tech\s+lead|team\s+lead|lead\s+developer|trưởng\s+nhóm|lead\b)\b/i.test(
          normalized,
        ),
      hasSeniorTitle:
        /\b(senior|sr\.?\s+dev|sr\.\s+engineer|principal|staff\s+engineer)\b/i.test(
          normalized,
        ),
      hasMidTitle:
        /\b(mid[- ]?level|intermediate|experienced\s+developer)\b/i.test(
          normalized,
        ),
      hasJuniorTitle:
        /\b(junior|jr\.?\s|fresher|fresh\s+graduate|entry[- ]?level)\b/i.test(
          normalized,
        ),
      hasInternTitle:
        /\b(intern|thực\s*tập|internship|student\s+developer)\b/i.test(
          normalized,
        ),
      hasArchitectKeyword:
        /\b(architect|designed\s+architecture|system\s+architecture|architected)\b/i.test(
          normalized,
        ),
      hasMicroservices:
        /\b(microservices?|micro[- ]?service|service[- ]?mesh|grpc|event[-\s]driven)\b/i.test(
          normalized,
        ),
      hasDistributed:
        /\b(distributed|kafka|rabbitmq|event\s+queue|cqrs|saga\s+pattern)\b/i.test(
          normalized,
        ),
      hasSystemDesign:
        /\b(system\s+design|hld|lld|high[- ]?level\s+design|low[- ]?level\s+design|scalab)\b/i.test(
          normalized,
        ),
      hasTeamLead:
        /\b(managed?\s+\d+|led\s+(a\s+)?team|mentored?\s+\d+|onboard|hire[sd]?)\b/i.test(
          normalized,
        ),
      hasMetrics: POSITIVE_IMPACT_PHRASES.some((p) => p.test(normalized)),
      hasComplexProject: COMPLEXITY_PATTERNS.high.some((p) =>
        p.test(normalized),
      ),
      hasSimpleProject:
        COMPLEXITY_PATTERNS.low.some((p) => p.test(normalized)) &&
        !COMPLEXITY_PATTERNS.high.some((p) => p.test(normalized)),
      hasOnlyListedSkills: false, // set after skill analysis
    };
  }

  /**
   * Production rules (ordered by priority, forward-chaining).
   */
  private readonly RULES: Rule[] = [
    // Lead / Architect
    {
      id: 'rule_lead',
      priority: 100,
      condition: (f) => f.hasLeadTitle || (f.hasTeamLead && f.years >= 5),
      conclusion: {
        level: 'Lead',
        levelReason: 'Phát hiện từ khóa quản lý đội nhóm hoặc tech lead.',
        levelConfidence: 0.9,
      },
    },
    // Senior
    {
      id: 'rule_senior_explicit',
      priority: 90,
      condition: (f) => f.hasSeniorTitle && f.years >= 4,
      conclusion: {
        level: 'Senior',
        levelReason: 'Tiêu đề Senior kết hợp với kinh nghiệm từ 4+ năm.',
        levelConfidence: 0.88,
      },
    },
    {
      id: 'rule_senior_arch',
      priority: 85,
      condition: (f) => f.hasArchitectKeyword && f.hasMetrics,
      conclusion: {
        level: 'Senior',
        levelReason:
          'CV đề cập thiết kế kiến trúc hệ thống và có thành tích định lượng.',
        levelConfidence: 0.85,
      },
    },
    {
      id: 'rule_senior_complex',
      priority: 80,
      condition: (f) => f.hasMicroservices && f.hasSystemDesign && f.years >= 3,
      conclusion: {
        level: 'Senior',
        levelReason: 'Làm việc với microservices và system design từ 3+ năm.',
        levelConfidence: 0.8,
      },
    },
    // Middle
    {
      id: 'rule_mid_explicit',
      priority: 70,
      condition: (f) => f.hasMidTitle,
      conclusion: {
        level: 'Middle',
        levelReason: 'CV tự ghi nhận mid-level / intermediate developer.',
        levelConfidence: 0.8,
      },
    },
    {
      id: 'rule_mid_years',
      priority: 65,
      condition: (f) => f.years >= 3 && !f.hasSeniorTitle && !f.hasLeadTitle,
      conclusion: {
        level: 'Middle',
        levelReason: `${3}+ năm kinh nghiệm phát hiện từ mốc thời gian trong CV.`,
        levelConfidence: 0.72,
      },
    },
    {
      id: 'rule_mid_complexity',
      priority: 60,
      condition: (f) =>
        f.hasComplexProject &&
        f.hasMetrics &&
        !f.hasLeadTitle &&
        !f.hasSeniorTitle,
      conclusion: {
        level: 'Middle',
        levelReason:
          'Dự án phức tạp với thành tích đo lường được, chưa đủ dấu hiệu Senior.',
        levelConfidence: 0.7,
      },
    },
    // Junior
    {
      id: 'rule_junior_explicit',
      priority: 50,
      condition: (f) => f.hasJuniorTitle,
      conclusion: {
        level: 'Junior',
        levelReason: 'CV tự ghi nhận Junior developer.',
        levelConfidence: 0.8,
      },
    },
    {
      id: 'rule_junior_years',
      priority: 45,
      condition: (f) =>
        f.years >= 1 && f.years < 3 && !f.hasSeniorTitle && !f.hasMidTitle,
      conclusion: {
        level: 'Junior',
        levelReason: '1–2 năm kinh nghiệm phát hiện từ mốc thời gian trong CV.',
        levelConfidence: 0.7,
      },
    },
    // Fresher
    {
      id: 'rule_fresher',
      priority: 40,
      condition: (f) =>
        /\b(fresher|fresh\s+graduate|mới\s+ra\s+trường)\b/i.test(f.normalized),
      conclusion: {
        level: 'Fresher',
        levelReason: 'CV ghi nhận là Fresher hoặc mới tốt nghiệp.',
        levelConfidence: 0.85,
      },
    },
    // Intern
    {
      id: 'rule_intern',
      priority: 30,
      condition: (f) => f.hasInternTitle,
      conclusion: {
        level: 'Intern',
        levelReason: 'CV ghi nhận đang/đã là thực tập sinh.',
        levelConfidence: 0.9,
      },
    },
    // Default
    {
      id: 'rule_default_junior',
      priority: 1,
      condition: () => true,
      conclusion: {
        level: 'Junior',
        levelReason:
          'Không đủ thông tin để xác định chính xác, mặc định Junior.',
        levelConfidence: 0.4,
      },
    },
  ];

  /**
   * Run forward chaining on facts → fire first matching rule.
   */
  private runForwardChaining(facts: Facts): {
    level: ExperienceLevel;
    reason: string;
    confidence: number;
  } {
    const sortedRules = [...this.RULES].sort((a, b) => b.priority - a.priority);

    for (const rule of sortedRules) {
      if (rule.condition(facts)) {
        const years = facts.years;
        // Personalize the reason with actual year count
        let reason = rule.conclusion.levelReason ?? 'Xác định tự động.';
        if (years > 0 && reason.includes('năm')) {
          reason = reason.replace(/\d+(\.\d+)?\s*năm/, `${years} năm`);
        }
        return {
          level: rule.conclusion.level ?? 'Junior',
          reason,
          confidence: rule.conclusion.levelConfidence ?? 0.5,
        };
      }
    }
    return { level: 'Junior', reason: 'Mặc định Junior.', confidence: 0.4 };
  }

  /**
   * Assess experience level using the expert system.
   */
  assessLevel(cvText: string): LevelAssessment {
    const facts = this.extractFacts(cvText);
    const { level, reason, confidence } = this.runForwardChaining(facts);
    return { level, reason, confidence };
  }

  /**
   * Evaluate project quality from CV text.
   */
  evaluateProjectQuality(cvText: string): ProjectQuality {
    const normalized = normalizeText(cvText);
    let complexityScore = 0;

    // High complexity signals (+2 each)
    for (const p of COMPLEXITY_PATTERNS.high) {
      if (p.test(normalized)) complexityScore += 2;
    }

    // Medium complexity signals (+1 each)
    for (const p of COMPLEXITY_PATTERNS.medium) {
      if (p.test(normalized)) complexityScore += 1;
    }

    // Low complexity signals (-1 each)
    for (const p of COMPLEXITY_PATTERNS.low) {
      if (p.test(normalized)) complexityScore -= 1;
    }

    // Positive impact boosts
    if (POSITIVE_IMPACT_PHRASES.some((p) => p.test(normalized))) {
      complexityScore += 2;
    }

    complexityScore = Math.max(0, Math.min(10, complexityScore));

    let rating: ProjectQuality['rating'];
    let details: string;

    if (complexityScore >= 7) {
      rating = 'Xuất sắc';
      details =
        'Dự án có độ phức tạp cao (microservices, system design, số liệu định lượng). Thể hiện tư duy kỹ thuật cấp senior.';
    } else if (complexityScore >= 4) {
      rating = 'Tốt';
      details =
        'Dự án thực tế với công nghệ phù hợp. Có đóng góp rõ ràng nhưng chưa thể hiện độ phức tạp kiến trúc cao.';
    } else if (complexityScore >= 2) {
      rating = 'Trung bình';
      details =
        'Dự án mức cơ bản, có công nghệ tiêu chuẩn. Thiếu số liệu định lượng và mô tả vai trò chi tiết.';
    } else {
      rating = 'Yếu';
      details =
        'Dự án đơn giản hoặc chủ yếu là clone/tutorial. Cần bổ sung dự án thực tế có quy mô và thách thức kỹ thuật rõ ràng.';
    }

    return { rating, details, complexityScore };
  }

  /**
   * Generate employer insight based on overall score and CV analysis.
   */
  generateEmployerInsight(
    overallScore: number,
    level: ExperienceLevel,
    missingSkills: string[],
    projectQuality: ProjectQuality,
    localFit?: LocalFit | null,
  ): EmployerInsight {
    // Hire recommendation
    let hire_recommendation: HireRecommendation;
    if (localFit === null) {
      hire_recommendation = 'Chưa có mô tả công việc';
    } else if (localFit) {
      const choices = {
        A: 'Không phù hợp',
        B: 'Cân nhắc',
        C: 'Nên mời phỏng vấn',
      } as const;
      hire_recommendation = choices[localFit.label];
    } else if (overallScore >= 72) {
      hire_recommendation = 'Nên mời phỏng vấn';
    } else if (overallScore >= 50) {
      hire_recommendation = 'Cân nhắc';
    } else {
      hire_recommendation = 'Không phù hợp';
    }

    // Interview focus
    const interview_focus: string[] = [];

    const pending = toVerify(localFit);
    if (pending) {
      for (const row of pending.slice(0, 2)) {
        const name = skillNames(row);
        interview_focus.push(
          row.minimumMonths
            ? `Xác minh thời gian sử dụng ${name} trong từng công việc. Tin yêu cầu ít nhất ${row.minimumMonths} tháng.`
            : `Đề nghị ứng viên mô tả một lần áp dụng ${name} trong thực tế.`,
        );
      }
    } else if (missingSkills.length > 0) {
      interview_focus.push(
        `Kiểm tra thực tế các kỹ năng: ${missingSkills.slice(0, 3).join(', ')} (chưa nhận diện được trong CV).`,
      );
    }

    if (['Intern', 'Fresher'].includes(level)) {
      interview_focus.push(
        'Đánh giá khả năng học hỏi và tư duy problem-solving qua bài test kỹ thuật cơ bản.',
      );
    } else if (level === 'Junior') {
      interview_focus.push(
        'Hỏi về cách ứng viên debug vấn đề thực tế và làm việc độc lập trong dự án.',
      );
    } else if (['Middle', 'Senior'].includes(level)) {
      interview_focus.push(
        'Hỏi về kinh nghiệm thiết kế hệ thống và các quyết định kỹ thuật trong dự án quy mô vừa/lớn.',
      );
    } else if (level === 'Lead') {
      interview_focus.push(
        'Đánh giá kỹ năng quản lý đội nhóm, lập kế hoạch kỹ thuật, và giải quyết xung đột.',
      );
    }

    if (projectQuality.complexityScore < 3) {
      interview_focus.push(
        'Yêu cầu ứng viên trình bày chi tiết 1 dự án thực tế, vai trò cụ thể và thách thức kỹ thuật.',
      );
    }

    if (interview_focus.length === 0) {
      interview_focus.push(
        'Xác nhận kinh nghiệm thực tế với các công nghệ cốt lõi trong JD.',
      );
      interview_focus.push(
        'Hỏi về khả năng làm việc nhóm và quản lý thời gian khi có nhiều task song song.',
      );
    }

    // Onboarding risk
    let onboarding_risk: string;
    if (pending) {
      onboarding_risk = pending.length
        ? `Còn ${pending.length} yêu cầu bắt buộc cần xác minh trước khi đánh giá nhu cầu đào tạo.`
        : 'Cần trao đổi với ứng viên để xác nhận mức độ thành thạo và nhu cầu đào tạo.';
    } else if (missingSkills.length >= 4) {
      onboarding_risk = `Rủi ro cao: Ứng viên thiếu ${missingSkills.length} kỹ năng quan trọng (${missingSkills.slice(0, 3).join(', ')}...). Cần lộ trình đào tạo rõ ràng.`;
    } else if (['Intern', 'Fresher'].includes(level)) {
      onboarding_risk =
        'Cần đầu tư thời gian mentoring và đào tạo quy trình làm việc. Phù hợp nếu team có người hướng dẫn.';
    } else if (
      projectQuality.complexityScore < 3 &&
      ['Middle', 'Senior'].includes(level)
    ) {
      onboarding_risk =
        'Chú ý: Level tự khai báo có thể không khớp với độ phức tạp dự án thực tế. Nên có vòng test kỹ thuật trước khi quyết định.';
    } else if (hire_recommendation === 'Nên mời phỏng vấn') {
      onboarding_risk =
        'Rủi ro thấp. Ứng viên có nền tảng phù hợp, cần thời gian làm quen với quy trình và codebase.';
    } else {
      onboarding_risk =
        'Rủi ro trung bình. Có một số khoảng cách kỹ năng cần bổ sung trong 1–2 tháng đầu.';
    }

    return { hire_recommendation, interview_focus, onboarding_risk };
  }

  /**
   * Generate a human-readable review text.
   * Template-based with score-conditional phrasing.
   */
  generateReview(params: {
    overallScore: number;
    level: ExperienceLevel;
    detectedRoles: string[];
    matchedSkillCount: number;
    missingSkillCount: number;
    projectQuality: ProjectQuality;
    jobTitle?: string;
  }): string {
    const {
      overallScore,
      level,
      detectedRoles,
      matchedSkillCount,
      missingSkillCount,
      projectQuality,
      jobTitle,
    } = params;

    const roleStr = detectedRoles.slice(0, 2).join('/') || 'kỹ thuật';
    const positionStr = jobTitle ? `vị trí ${jobTitle}` : `mảng ${roleStr}`;

    const qualityPhrase =
      projectQuality.complexityScore >= 7
        ? 'các dự án có độ phức tạp cao'
        : projectQuality.complexityScore >= 4
          ? 'các dự án thực tế phù hợp'
          : 'các dự án ở mức cơ bản';

    let opening: string;
    let skillComment: string;
    let closingRisk: string;

    if (overallScore >= 80) {
      opening = `Ứng viên thể hiện hồ sơ ấn tượng với ${matchedSkillCount} kỹ năng phù hợp cho ${positionStr}.`;
      closingRisk = 'Phù hợp để mời phỏng vấn vòng kỹ thuật.';
    } else if (overallScore >= 60) {
      opening = `Ứng viên có nền tảng phù hợp cho ${positionStr} với level tự đánh giá là ${level}.`;
      closingRisk = 'Nên có vòng test kỹ thuật để xác nhận khả năng thực tế.';
    } else {
      opening = `Ứng viên có kiến thức cơ bản nhưng chưa đáp ứng đầy đủ yêu cầu của ${positionStr}.`;
      closingRisk =
        'Cân nhắc kỹ trước khi mời phỏng vấn hoặc xem xét cho vị trí Junior/Intern.';
    }

    if (missingSkillCount > 3) {
      skillComment = `CV còn thiếu ${missingSkillCount} kỹ năng thường gặp của vị trí này.`;
    } else if (matchedSkillCount > 5) {
      skillComment = `CV bao phủ tốt các kỹ năng cốt lõi (${matchedSkillCount} kỹ năng nhận diện được).`;
    } else {
      skillComment =
        'Kỹ năng kỹ thuật ở mức cơ bản, cần đánh giá thêm qua phỏng vấn.';
    }

    const projectComment = `Kinh nghiệm dự án: ${qualityPhrase} (${projectQuality.rating}).`;

    return `${opening} ${projectComment} ${skillComment} ${closingRisk}`;
  }

  /**
   * Full expert system analysis for a CV.
   */
  analyze(params: {
    cvText: string;
    overallScore: number;
    detectedRoles: string[];
    matchedSkills: string[];
    missingSkills: string[];
    jobTitle?: string;
    // null = local scoring without a JD, undefined = legacy scoring.
    localFit?: LocalFit | null;
  }): ExpertSystemResult {
    const {
      cvText,
      overallScore,
      detectedRoles,
      matchedSkills,
      missingSkills,
      jobTitle,
    } = params;

    const levelAssessment = this.assessLevel(cvText);
    const projectQuality = this.evaluateProjectQuality(cvText);
    const employerInsight = this.generateEmployerInsight(
      overallScore,
      levelAssessment.level,
      missingSkills,
      projectQuality,
      params.localFit,
    );
    const fit = params.localFit;
    const pending = toVerify(fit);
    const review =
      fit !== undefined
        ? [
            `Chất lượng CV đạt ${overallScore}/100. Cấp độ ước tính là ${levelAssessment.level}.`,
            fit &&
              `Mức độ phù hợp với công việc đạt ${fit.score}/100 (${fit.labelVi.toLowerCase()}).`,
            fit &&
              pending &&
              pending
                .slice(0, 2)
                .map((r) => r.explanation)
                .join(' '),
            fit &&
              !pending &&
              fit.skillCoverage !== null &&
              `CV có ${matchedSkills.length}/${matchedSkills.length + missingSkills.length} kỹ năng nhận diện được trong mô tả công việc.`,
            fit &&
              !pending &&
              missingSkills.length > 0 &&
              `Chưa tìm thấy ${missingSkills.slice(0, 3).join(', ')} trong CV.`,
          ]
            .filter(Boolean)
            .join(' ')
        : this.generateReview({
            overallScore,
            level: levelAssessment.level,
            detectedRoles,
            matchedSkillCount: matchedSkills.length,
            missingSkillCount: missingSkills.length,
            projectQuality,
            jobTitle,
          });

    return { levelAssessment, projectQuality, employerInsight, review };
  }
}
