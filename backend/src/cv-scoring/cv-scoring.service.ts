import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
const mammoth = require('mammoth');
import { JobDocument } from '../jobs/schemas/job.schema';
import { CvScore, CvScoreDocument } from './schemas/cv-score.schema';
import {
  ROLE_MAPPING,
  ROLE_KNOWLEDGE_BASE,
  SKILL_WEIGHTS,
  INDUSTRY_WEIGHT_CONFIG,
  analyzeCVLocal,
  CVAnalysisResult,
} from './constants/knowledge-base';
import { ApplicationDocument } from '../jobs/schemas/application.schema';
import { NotificationsGateway } from '../admin/gateways/notifications.gateway';
import { AppLogger } from '../common/logger.service';
import { Settings, SettingsDocument } from '../admin/schemas/settings.schema';
import { AiEngineService } from '../ai-engine/ai-engine.service';

@Injectable()
export class CvScoringService {
  private readonly logger = AppLogger.forContext(CvScoringService.name);

  // ── Legacy Gemini fields (kept for backward compat, will not be used) ──
  private geminiApiKey: string | null = null;
  private readonly GEMINI_MODEL = 'gemini-3.1-flash-lite';
  private readonly GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models`;

  constructor(
    private configService: ConfigService,
    @InjectModel(CvScore.name) private cvScoreModel: Model<CvScoreDocument>,
    @InjectModel('Application')
    private applicationModel: Model<ApplicationDocument>,
    @InjectModel(Settings.name) private settingsModel: Model<SettingsDocument>,
    private notificationsGateway: NotificationsGateway,
    private readonly aiEngine: AiEngineService,
  ) {
    // AI Engine local is always available — no API key needed.
    this.logger.success(
      'AI Engine Local (TF-IDF + Naive Bayes + KNN + BM25 + Expert System) đã sẵn sàng.',
      { action: 'init' },
    );
    // Keep reading GEMINI_API_KEY for display purposes only (admin settings)
    const apiKey = this.configService.get<string>('GEMINI_API_KEY');
    if (apiKey) {
      this.geminiApiKey = apiKey;
      this.logger.warn(
        'GEMINI_API_KEY được phát hiện nhưng KHÔNG được sử dụng. Hệ thống đang chạy AI Engine local.',
        { action: 'init' },
      );
    }
  }

  // ─── AI Settings from DB ──────────────────────────────────────────────

  async getAiSettings(): Promise<{
    cvScoreEnabled: boolean;
    maxFileSizeMB: number;
    supportedFormats: string[];
    processingTimeoutSec: number;
    dailyScoreLimit: number;
  }> {
    const defaults = {
      cvScoreEnabled: true,
      maxFileSizeMB: 10,
      supportedFormats: ['pdf', 'doc', 'docx'],
      processingTimeoutSec: 60,
      dailyScoreLimit: 5,
    };
    try {
      const doc = await this.settingsModel.findOne({ key: 'global' }).exec();
      if (!doc) return defaults;
      const ai = (doc as any).ai || {};
      return { ...defaults, ...ai };
    } catch {
      return defaults;
    }
  }

  async checkDailyScoreLimit(
    userId: string,
  ): Promise<{ allowed: boolean; used: number; limit: number }> {
    const settings = await this.getAiSettings();
    if (!settings.cvScoreEnabled) {
      return { allowed: false, used: 0, limit: 0 };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const count = await this.cvScoreModel
      .countDocuments({
        userId: userId as any,
        createdAt: { $gte: today, $lt: tomorrow },
      })
      .exec();

    const remaining = settings.dailyScoreLimit - count;
    return {
      allowed: remaining > 0,
      used: count,
      limit: settings.dailyScoreLimit,
    };
  }

  async findScoreById(id: string): Promise<CvScoreDocument | null> {
    try {
      return await this.cvScoreModel.findById(id).exec();
    } catch {
      return null;
    }
  }

  async findScoreByCvUrl(cvUrl: string): Promise<CvScoreDocument | null> {
    try {
      return await this.cvScoreModel
        .findOne({ cvUrl })
        .sort({ createdAt: -1 })
        .exec();
    } catch {
      return null;
    }
  }

  private async callGemini(prompt: string): Promise<string | null> {
    if (!this.geminiApiKey) return null;
    const url = `${this.GEMINI_API_URL}/${this.GEMINI_MODEL}:generateContent?key=${this.geminiApiKey}`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!response.ok) {
        const errBody = await response.text();
        this.logger.error(`Gemini API error ${response.status}: ${errBody}`);
        return null;
      }
      const data = await response.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    } catch (err) {
      this.logger.error('Failed to call Gemini API', err);
      return null;
    }
  }

  /**
   * Clean up Vietnamese text extracted from PDFs.
   * PDF text extraction often produces garbled Unicode due to font encoding issues.
   * This function attempts to fix common problems:
   * - Unicode normalization (NFD → NFC) to fix decomposed Vietnamese characters
   * - Removing excessive replacement characters (\uFFFD)
   * - Normalizing whitespace
   */
  private cleanupVietnameseText(text: string): string {
    if (!text || text.length === 0) return text;

    let cleaned = text;

    // 1. Normalize Unicode to composed form (NFC)
    // Many PDFs store Vietnamese as NFD (decomposed) which causes regex issues
    cleaned = cleaned.normalize('NFC');

    // 2. Remove Unicode replacement characters (common in broken font encoding)
    cleaned = cleaned.replace(/\uFFFD/g, '');

    // 3. Collapse spaced-letter headings produced by decorative PDF fonts.
    //    Pattern: single uppercase/lowercase letters (or short segments) separated
    //    by single spaces — e.g. "R E A C T  N A T I V E" → "REACT NATIVE"
    //    Strategy: on each line, if >60% of tokens are single characters,
    //    treat the whole line as spaced-out text and collapse it.
    cleaned = cleaned
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (trimmed.length === 0) return line;
        const tokens = trimmed.split(/\s+/);
        const singleCharCount = tokens.filter((t) => t.length <= 2).length;
        // Heuristic: ≥55% single/double-char tokens → spaced heading
        if (tokens.length >= 4 && singleCharCount / tokens.length >= 0.55) {
          // Collapse by removing spaces between single chars but keep word breaks
          // Group consecutive single-char tokens, merge them, leave longer tokens
          const groups: string[] = [];
          let buffer: string[] = [];
          for (const tok of tokens) {
            if (tok.length <= 2) {
              buffer.push(tok);
            } else {
              if (buffer.length) { groups.push(buffer.join('')); buffer = []; }
              groups.push(tok);
            }
          }
          if (buffer.length) groups.push(buffer.join(''));
          return groups.join(' ');
        }
        return line;
      })
      .join('\n');

    // 4. Collapse multiple spaces and trim
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    // 5. Fix line breaks - ensure proper line separation
    cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

    return cleaned;
  }

  async parsePdf(
    buffer: Buffer,
    fileName: string = 'uploaded_cv.pdf',
  ): Promise<string> {
    try {
      const lowerName = fileName.toLowerCase();
      if (lowerName.endsWith('.docx') || lowerName.endsWith('.doc')) {
        const result = await mammoth.extractRawText({ buffer });
        return this.cleanupVietnameseText(result.value);
      }

      // Use pdfjs-dist (v5+) for robust PDF text extraction.
      // Dynamic import because pdfjs-dist v5 is ESM-only.
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const uint8Array = new Uint8Array(buffer);
      const loadingTask = pdfjsLib.getDocument({ data: uint8Array });
      const pdfDocument = await loadingTask.promise;

      const pages: string[] = [];
      const Y_TOLERANCE = 5; // tolerance in PDF units for items on the same line

      for (let i = 1; i <= pdfDocument.numPages; i++) {
        const page = await pdfDocument.getPage(i);
        const content = await page.getTextContent();

        // Get text items only (filter out marked content items)
        const textItems = (content.items as any[]).filter(
          (item: any) => item.str !== undefined && item.transform !== undefined,
        );

        // Sort by Y-position (descending = top-to-bottom in PDF coords)
        // then X-position (ascending = left-to-right)
        const sortedItems = [...textItems].sort((a: any, b: any) => {
          const yDiff = b.transform[5] - a.transform[5];
          if (Math.abs(yDiff) > Y_TOLERANCE) return yDiff; // different line
          return a.transform[4] - b.transform[4]; // same line, left-to-right
        });

        // Build text with proper line breaks based on Y-position changes
        const lineParts: string[] = [];
        let currentLine: string[] = [];
        let lastY: number | null = null;

        for (const item of sortedItems) {
          const y = item.transform[5];
          const str = item.str || '';

          if (lastY !== null && Math.abs(y - lastY) > Y_TOLERANCE) {
            // Y changed significantly → new line; collapse spaced-letter heading
            const lineStr = currentLine.join(' ').replace(/\s+/g, ' ').trim();
            lineParts.push(this.collapseSpacedLetters(lineStr));
            currentLine = [];
          }

          currentLine.push(str);
          lastY = y;
        }

        // Don't forget the last line
        if (currentLine.length > 0) {
          const lineStr = currentLine.join(' ').replace(/\s+/g, ' ').trim();
          lineParts.push(this.collapseSpacedLetters(lineStr));
        }

        const pageText = lineParts.join('\n');

        pages.push(pageText);
      }

      const rawText = pages.join('\n\n');
      return this.cleanupVietnameseText(rawText);
    } catch (error) {
      this.logger.error('Failed to parse document', error);
      throw new Error(
        'Failed to parse document. Ensure it is a valid PDF or Word file.',
      );
    }
  }

  async findExistingScore(
    userId: string,
    jobId?: string,
    cvUrl?: string,
  ): Promise<CvScoreDocument | null> {
    const query: any = { userId };
    if (jobId) query.jobId = jobId;
    if (cvUrl) query.cvUrl = cvUrl;

    // Find the most recent score for this user/job/cv
    return this.cvScoreModel.findOne(query).sort({ createdAt: -1 }).exec();
  }

  async saveScore(
    userId: string,
    result: any,
    type: string,
    jobId?: string,
    cvUrl?: string,
    pdfBuffer?: Buffer,
  ): Promise<CvScoreDocument> {
    const scoreValue = result.overall || result.score || 0;
    // Normalize grade: A+, B+ → A, B, etc.
    const gradeValue = result.grade
      ? (result.grade as string).replace('+', '')
      : 'N/A';
    const newScore = new this.cvScoreModel({
      userId,
      jobId,
      cvUrl: cvUrl || 'default_cv',
      score: scoreValue,
      overall: scoreValue,
      grade: gradeValue,
      analysis: result,
      type,
      pdfBuffer,
    });
    const saved = await newScore.save();

    // Emit realtime update for admin dashboard
    try {
      this.notificationsGateway.emitDashboardUpdateNeeded();
    } catch (e) {
      this.logger.warn('Failed to emit dashboard update via WebSocket', e);
    }

    return saved;
  }

  private scoreByKeywords(cvText: string, job: JobDocument): number {
    const requirements = job.requirements || [];
    const tags = job.tags || [];
    const allKeywords = [...new Set([...requirements, ...tags])].filter(
      (k) => k && k.trim() !== '',
    );

    if (allKeywords.length === 0) return 0; // Cannot score by keywords

    const cvLower = cvText.toLowerCase();
    // Also create a fuzzy-normalized version for matching
    const cvFuzzy = cvLower.replace(/[-._\s]+/g, '');

    let matches = 0;

    for (const keyword of allKeywords) {
      const kw = keyword.toLowerCase().trim();
      // Exact match
      if (cvLower.includes(kw)) {
        matches++;
        continue;
      }
      // Fuzzy match: strip dots/dashes/spaces (only for multi-char keywords)
      const kwFuzzy = kw.replace(/[-._\s]+/g, '');
      if (kwFuzzy.length >= 4 && cvFuzzy.includes(kwFuzzy)) {
        matches++;
      }
    }

    const ratio = matches / allKeywords.length;

    // Use exponential curve so matching ~30% of keywords → ~78% of max score
    // matching ~15% of keywords → ~53% of max score (still decent)
    const effectiveRatio = 1 - Math.exp(-5 * ratio);
    // effectiveRatio is 0..1, scale to 1..10 score
    const rawScore = effectiveRatio * 10;
    return Math.max(1, Math.min(10, Math.round(rawScore)));
  }

  private detectRole(cvText: string, jobContext?: JobDocument, targetPosition?: string): string {
    const textToSearch = `${jobContext?.title || ''} ${targetPosition || ''} ${jobContext?.description || ''}`.toLowerCase();
    
    // Sort keys by length DESC so more-specific keys ("react native developer") win
    // over shorter overlapping keys ("react" or "mobile").
    const sortedKeys = Object.keys(ROLE_MAPPING).sort((a, b) => b.length - a.length);

    // First, look for matches in the job context or target position.
    for (const key of sortedKeys) {
      if (textToSearch.includes(key)) {
        const mappedVal = ROLE_MAPPING[key];
        return Array.isArray(mappedVal) ? mappedVal[0] : mappedVal;
      }
    }

    // Scan the CV text — try both normal text AND no-space version
    // (PDF decorative fonts produce "REACTNATIVEDEVELOPER" as one concatenated token)
    const cvLower = cvText.toLowerCase();
    const cvNoSpace = cvLower.replace(/\s+/g, ''); // "reactnativedeveloper..."
    const roleCounts: Record<string, number> = {};

    for (const key of sortedKeys) {
      const mappedVal = ROLE_MAPPING[key];
      const roles = Array.isArray(mappedVal) ? mappedVal : [mappedVal];
      const keyNoSpace = key.replace(/\s+/g, '');

      // Try normal word-boundary match first
      const escapedKey = key.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      const normalMatches = cvLower.match(new RegExp(`\\b${escapedKey}\\b`, 'gi'));
      if (normalMatches) {
        for (const role of roles) {
          roleCounts[role] = (roleCounts[role] || 0) + normalMatches.length * 2; // weight normal matches higher
        }
        continue;
      }

      // Fallback: check if the no-space key appears in no-space CV text
      // e.g. "reactnative" found in "reactnativedeveloperintern..."
      if (keyNoSpace.length >= 6 && cvNoSpace.includes(keyNoSpace)) {
        for (const role of roles) {
          roleCounts[role] = (roleCounts[role] || 0) + 1;
        }
      }
    }

    // Find highest frequency role
    let bestRole = 'backend'; // default fallback
    let maxCount = 0;
    for (const [role, count] of Object.entries(roleCounts)) {
      if (count > maxCount) {
        maxCount = count;
        bestRole = role;
      }
    }
    return bestRole;
  }

  private getTopKeywords(role: string): string[] {
    const keywords = ROLE_KNOWLEDGE_BASE[role] || [];
    const weights = SKILL_WEIGHTS[role] || {};
    
    // Sort keywords: higher weight first, fallback to 1 if not in weights
    const sorted = [...keywords].sort((a, b) => {
      const weightA = weights[a] || 1;
      const weightB = weights[b] || 1;
      return weightB - weightA;
    });

    return sorted.slice(0, 10);
  }

  buildIndustryWeightedPrompt(
    cvText: string,
    role: string,
    jobContext?: JobDocument,
  ): string {
    const config = INDUSTRY_WEIGHT_CONFIG[role];
    if (!config) return '';

    return `
### TIÊU CHÍ ƯU TIÊN THEO NGÀNH NGHỀ (${role.toUpperCase()}):
- ${config.description}
- Kỹ năng/Công nghệ/Kế hoạch được ĐÁNH GIÁ CAO (Trọng số cao): ${config.priority.join(', ')}
- Kỹ năng/Công nghệ được xem là THỨ YẾU/PHỤ TRỢ (Trọng số thấp): ${config.secondary.join(', ')}
- Hãy đặc biệt lưu ý: đánh giá mức độ thành thạo thực sự dựa trên sự xuất hiện và mô tả các kỹ năng trọng yếu trong các dự án thực tế, không chỉ dựa trên danh sách liệt kê.
`;
  }

  async scoreCV(
    pdfBuffer: Buffer,
    job: JobDocument,
    candidateId?: string,
  ): Promise<any> {
    const fileName = 'uploaded_cv.pdf'; // Default or from file if available

    // 1. Check for existing score from candidate for this job
    if (candidateId) {
      const existing = await this.findExistingScore(
        candidateId,
        (job as any)._id.toString(),
      );
      // Skip reuse if the existing score is a stub (created during application upload, not actually scored)
      if (existing && existing.analysis && (existing.overall ?? 0) > 0) {
        this.logger.log('Tái sử dụng điểm số AI có sẵn', {
          action: 'reuse_score',
          userId: candidateId,
          jobTitle: job.title,
        });

        // Generate contextual evaluation based on existing analysis
        const employerContext = await this.generateEmployerContext(
          existing.analysis,
          job,
        );

        // Save generated recruiter review back into the score model
        existing.analysis = {
          ...(existing.analysis || {}),
          review: employerContext.evaluation || existing.analysis.review || 'Đã duyệt qua hồ sơ',
          feedback: employerContext.evaluation || existing.analysis.feedback || 'Đã duyệt qua hồ sơ',
          employer_insight: employerContext.employer_insight,
        };
        existing.markModified('analysis');
        existing.type = 'employer_match';
        await existing.save();

        // Make sure it is linked to the Application
        await this.applicationModel.updateOne(
          { jobId: (job as any)._id, candidateId: candidateId as any },
          { aiScoreId: existing._id },
        );

        return {
          ...existing.analysis,
          score: existing.score || 0,
          review: existing.analysis.review,
          reused: true,
        };
      }
    }

    const cvText = await this.parsePdf(pdfBuffer);

    // ── AI Engine Local (không cần API key) ─────────────────────
    this.logger.log('Phân tích CV với AI Engine local (employer_match)', {
      action: 'score_cv',
      jobTitle: job.title,
    });

    try {
      const aiResult = await this.aiEngine.analyzeCV({
        cvText,
        jobTitle: job.title,
        jobDescription: job.description,
        jobRequirements: job.requirements || [],
        jobTags: job.tags || [],
      });

      if (!aiResult.isValidCv) {
        throw new Error(aiResult.spamReason || 'Tài liệu không hợp lệ.');
      }

      const finalScore = Math.max(1, Math.min(10, Math.round(aiResult.overall / 10)));
      const finalResult = {
        id: 'cv_score_' + Date.now(),
        fileName,
        scoredAt: new Date().toISOString(),
        ...aiResult,
      };

      if (candidateId) {
        const saved = await this.saveScore(
          candidateId,
          finalResult,
          'employer_match',
          (job as any)._id.toString(),
          'employer_uploaded.pdf',
          pdfBuffer,
        );
        await this.applicationModel.updateOne(
          { jobId: (job as any)._id, candidateId: candidateId as any },
          { aiScoreId: saved._id, cvId: saved._id.toString() },
        );
        finalResult.id = saved._id.toString();
      }

      return { score: finalScore, ...finalResult };
    } catch (err) {
      if ((err as Error).message && !(err as Error).message.includes('AI Engine')) {
        // Re-throw business errors (e.g. invalid CV)
        throw err;
      }
      this.logger.fail('AI Engine thất bại, dùng KB fallback', { error: (err as Error).message });
    }

    // ── Fallback: Local Knowledge Base only ──────────────────────
    const localScore = this.scoreByKeywords(cvText, job);
    const matchPercentage = Math.round((localScore / 10) * 100);
    const fallbackReview = `Đánh giá tự động: CV của ứng viên khớp khoảng ${matchPercentage}% từ khóa yêu cầu của công việc.`;
    const overall = localScore * 10;
    const fallbackResult = {
      isValidCv: true,
      spamReason: '',
      overall,
      grade: overall >= 80 ? 'A' : overall >= 65 ? 'B' : overall >= 50 ? 'C' : 'D',
      gradeLabel: overall >= 80 ? 'Tốt' : overall >= 65 ? 'Khá' : overall >= 50 ? 'Trung bình' : 'Yếu',
      level_assessment: 'Junior',
      level_assessment_reason: 'Xác định tự động qua từ khóa cục bộ',
      recommended_roles: [job.title],
      project_quality: 'Chưa thể đánh giá chi tiết',
      skill_analysis: { used_in_projects: [], listed_only: [] },
      strengths: ['Khớp từ khóa tốt'],
      improvements: ['Cần rà soát và bổ sung chi tiết theo yêu cầu tuyển dụng'],
      review: fallbackReview,
      categories: [
        { key: 'skills_match', label: 'Kỹ năng', score: overall },
        { key: 'experience',   label: 'Kinh nghiệm', score: overall },
        { key: 'education',    label: 'Học vấn', score: overall },
        { key: 'format',       label: 'Trình bày', score: overall },
        { key: 'keywords',     label: 'Từ khóa ATS', score: overall },
      ],
      employer_insight: {
        hire_recommendation: overall >= 65 ? 'Cân nhắc' : 'Không phù hợp',
        interview_focus: ['Kiểm tra các kỹ năng thực tế dự án'],
        onboarding_risk: 'Cần đánh giá kỹ lưỡng hơn',
      },
    };

    if (candidateId) {
      const saved = await this.saveScore(
        candidateId, fallbackResult, 'employer_match',
        (job as any)._id.toString(), 'employer_uploaded.pdf', pdfBuffer,
      );
      await this.applicationModel.updateOne(
        { jobId: (job as any)._id, candidateId: candidateId as any },
        { aiScoreId: saved._id, cvId: saved._id.toString() },
      );
    }

    return { score: localScore, review: fallbackReview };
  }

  async generateEmployerContext(
    existingAnalysis: any,
    job: JobDocument,
  ): Promise<any> {
    if (!existingAnalysis) {
      return {
        evaluation: 'Không có dữ liệu phân tích trước đó cho ứng viên này. Tiến hành chấm điểm mới...',
        employer_insight: {
          hire_recommendation: 'Cân nhắc',
          interview_focus: ['Kiểm tra các dự án thực tế'],
          onboarding_risk: 'Thiếu thông tin chi tiết'
        }
      };
    }
    const prompt = `
Bạn là một Head of Talent Acquisition với 10 năm kinh nghiệm tuyển dụng IT. Dưới đây là kết quả phân tích CV của một ứng viên cho vị trí: ${job.title}.

Dữ liệu phân tích hiện có:
- Điểm tổng quát: ${existingAnalysis.overall || existingAnalysis.score}/100
- Điểm mạnh: ${existingAnalysis.strengths?.join(', ') || 'Không có dữ liệu'}
- Cần cải thiện: ${existingAnalysis.improvements?.join(', ') || 'Không có dữ liệu'}
- Nhận xét chi tiết: ${existingAnalysis.categories?.map((c) => c.feedback).join('; ') || 'Không có dữ liệu'}

Hãy viết một bản đánh giá và phân tích dành riêng cho Nhà tuyển dụng.
Trả về JSON theo định dạng chính xác sau (vui lòng phản hồi bằng tiếng Việt):
{
  "evaluation": "nội dung đánh giá cụ thể (khoảng 3-4 câu, tiếng Việt)",
  "employer_insight": {
    "hire_recommendation": "Nên mời phỏng vấn / Cân nhắc / Không phù hợp",
    "interview_focus": ["Điểm cần hỏi sâu khi phỏng vấn 1", "Điểm 2"],
    "onboarding_risk": "Rủi ro nếu tuyển: ứng viên có thể thiếu gì"
  }
}
`;
    const result = await this.callGemini(prompt);
    if (result) {
      try {
        const cleaned = result
          .replace(/^```json\s*/i, '')
          .replace(/\s*```$/i, '');
        const parsed = JSON.parse(cleaned);
        return {
          evaluation: parsed.evaluation || parsed.review || parsed.text || 'Nhận xét tự động từ AI.',
          employer_insight: parsed.employer_insight || {
            hire_recommendation: 'Cân nhắc',
            interview_focus: ['Kiểm tra các dự án thực tế trong CV', 'Xác minh các kỹ năng chuyên môn'],
            onboarding_risk: 'Cần đánh giá thêm trong quá trình thử việc'
          }
        };
      } catch (err) {
        this.logger.error('Failed to parse employer context JSON', err);
      }
    }
    
    // Fallback if callGemini fails
    const scoreVal = existingAnalysis.overall || existingAnalysis.score || 50;
    return {
      evaluation: 'Tái sử dụng phân tích hiện tại của ứng viên. Vui lòng xem chi tiết điểm số.',
      employer_insight: {
        hire_recommendation: scoreVal >= 80 ? 'Nên mời phỏng vấn' : scoreVal >= 60 ? 'Cân nhắc' : 'Không phù hợp',
        interview_focus: ['Kiểm tra các dự án thực tế trong CV', 'Kiểm tra mức độ thành thạo kỹ năng cốt lõi'],
        onboarding_risk: 'Cần xác minh kinh nghiệm thực tế'
      }
    };
  }

  private evaluateCandidateLocalScore(
    cvText: string,
    targetPosition: string,
    fileName: string,
    jobContext?: JobDocument,
  ) {
    // Use the advanced fallback engine from knowledge-base.ts
    // Try to extract a valid role key from the target position string
    const posLower = targetPosition.toLowerCase();
    let targetRole: string | undefined;
    for (const [key] of Object.entries(ROLE_MAPPING)) {
      if (posLower.includes(key)) {
        targetRole = key;
        break;
      }
    }

    const analysisResult = analyzeCVLocal(cvText, targetRole || targetPosition);

    // If jobContext is provided, augment the skills analysis with job-specific requirements/tags
    if (
      jobContext &&
      (jobContext.requirements?.length || jobContext.tags?.length)
    ) {
      const jobKeywords = [
        ...(jobContext.requirements || []),
        ...(jobContext.tags || []),
      ].filter((k) => k && k.trim() !== '');
      const textLower = cvText.toLowerCase();
      let jobMatches = 0;
      for (const kw of jobKeywords) {
        if (textLower.includes(kw.toLowerCase())) jobMatches++;
      }
      const jobMatchRatio =
        jobKeywords.length > 0 ? jobMatches / jobKeywords.length : 0.5;

      // Blend the knowledge-base skills score with job-specific match (weighted 70% KB, 30% job-specific)
      const kbSkillsScore = analysisResult.breakdown.skills.score;
      const jobSkillsScore = Math.round(
        jobMatchRatio * analysisResult.breakdown.skills.maxScore,
      );
      const blendedSkillsScore = Math.round(
        kbSkillsScore * 0.7 + jobSkillsScore * 0.3,
      );
      analysisResult.breakdown.skills.score = Math.min(
        blendedSkillsScore,
        analysisResult.breakdown.skills.maxScore,
      );

      // Recalculate overall score since skills weight changed
      const rawTotal =
        analysisResult.breakdown.skills.score +
        analysisResult.breakdown.experience.score +
        analysisResult.breakdown.education.score +
        analysisResult.breakdown.certifications.score +
        analysisResult.breakdown.softSkills.score +
        analysisResult.breakdown.presentation.score;
      analysisResult.overallScore = Math.min(
        Math.max(Math.round(rawTotal), 0),
        100,
      );

      // Recalculate grade to match the adjusted overall score
      // Standard thresholds: A≥85, B≥70, C≥55, D<55
      const g = analysisResult.overallScore;
      if (g >= 85) analysisResult.grade = 'A';
      else if (g >= 70) analysisResult.grade = 'B';
      else if (g >= 55) analysisResult.grade = 'C';
      else analysisResult.grade = 'D';
    }

    // Transform CVAnalysisResult to the legacy format expected by the frontend
    return this.transformAnalysisResult(
      analysisResult,
      fileName,
      targetPosition,
    );
  }

  /**
   * Transform CVAnalysisResult (from analyzeCVLocal) into the format
   * expected by the frontend (with categories, icons, etc.)
   */
  private transformAnalysisResult(
    result: CVAnalysisResult,
    fileName: string,
    targetPosition: string,
  ): any {
    const { overallScore, grade, breakdown, strengths, improvements } = result;

    // Grade label mapping — consistent with system-wide standard
    // A≥85: Tốt, B≥70: Khá, C≥55: Trung bình, D<55: Yếu
    const gradeLabelMap: Record<string, string> = {
      A: 'Tốt',
      B: 'Khá',
      C: 'Trung bình',
      D: 'Yếu',
    };

    // Simplify grade: A+ → A, B+ → B, C+ → C (frontend uses simple grades)
    const simpleGrade = (grade || 'D').replace('+', '');

    // Build 5 categories from the advanced breakdown
    const categories = [
      {
        key: 'skills_match',
        label: 'Kỹ năng phù hợp',
        score: breakdown.skills?.score ?? 50,
        icon: '🎯',
        feedback:
          (breakdown.skills?.matchedKeywords?.length ?? 0) > 0
            ? `Đáp ứng ${breakdown.skills.matchedKeywords.length} kỹ năng phù hợp`
            : (breakdown.skills?.missingKeywords?.length ?? 0) > 0
              ? `Thiếu kỹ năng quan trọng: ${breakdown.skills.missingKeywords.slice(0, 4).join(', ')}`
              : 'Cần bổ sung thêm kỹ năng chuyên môn',
        suggestions:
          (breakdown.skills?.missingKeywords?.length ?? 0) > 0
            ? breakdown.skills.missingKeywords
                .slice(0, 3)
                .map((k) => `Bổ sung: ${k}`)
            : ['Duy trì cập nhật kỹ năng mới'],
      },
      {
        key: 'experience',
        label: 'Kinh nghiệm làm việc',
        score: breakdown.experience?.score ?? 50,
        icon: '💼',
        feedback:
          breakdown.experience?.details?.length > 0
            ? breakdown.experience.details.join('. ')
            : 'Kinh nghiệm cần được mô tả chi tiết hơn',
        suggestions: [
          'Thêm kết quả đạt được (số liệu cụ thể)',
          'Mô tả rõ vai trò trong từng dự án',
        ],
      },
      {
        key: 'education',
        label: 'Học vấn & Chứng chỉ',
        score: Math.min(
          100,
          (breakdown.education?.score ?? 0) +
            ((breakdown.certifications?.found?.length ?? 0) > 0 ? 15 : 0),
        ),
        icon: '🎓',
        feedback:
          breakdown.education?.detected &&
          breakdown.education.detected !== 'Không phát hiện'
            ? `Phát hiện: ${breakdown.education.detected}${(breakdown.certifications?.found?.length ?? 0) > 0 ? '. Chứng chỉ: ' + breakdown.certifications.found.join(', ') : ''}`
            : 'Thiếu thông tin học vấn',
        suggestions:
          (breakdown.certifications?.found?.length ?? 0) === 0
            ? ['Cân nhắc lấy chứng chỉ chuyên ngành (AWS, GCP, PMP...)']
            : ['Duy trì và cập nhật chứng chỉ'],
      },
      {
        key: 'format',
        label: 'Định dạng & Trình bày',
        score: breakdown.presentation?.score ?? 50,
        icon: '📄',
        feedback:
          (breakdown.presentation?.sectionsFound?.length ?? 0) > 0
            ? `Phát hiện các phần: ${breakdown.presentation.sectionsFound.join(', ')}`
            : 'Bố cục chưa rõ ràng',
        suggestions:
          (breakdown.presentation?.sectionsMissing?.length ?? 0) > 0
            ? [`Bổ sung: ${breakdown.presentation.sectionsMissing.join(', ')}`]
            : ['Giữ CV trong 1-2 trang', 'Sử dụng font chuẩn'],
      },
      {
        key: 'keywords',
        label: 'Từ khóa & ATS',
        score: Math.min(
          100,
          Math.round(
            ((breakdown.skills?.score ?? 0) +
              (breakdown.presentation?.score ?? 0)) /
              2,
          ),
        ),
        icon: '🔍',
        feedback:
          (breakdown.skills?.matchedKeywords?.length ?? 0) > 0
            ? `CV chứa ${breakdown.skills.matchedKeywords.length} từ khóa phù hợp`
            : 'CV thiếu nhiều từ khóa quan trọng',
        suggestions: [
          'Sử dụng từ khóa đúng như JD yêu cầu',
          'Bổ sung thuật ngữ ngành phổ biến',
        ],
      },
    ];

    return {
      id: 'cv_score_' + Date.now(),
      fileName,
      scoredAt: new Date().toISOString(),
      overall: overallScore ?? 50,
      grade: simpleGrade,
      gradeLabel: gradeLabelMap[simpleGrade] || 'N/A',
      categories,
      strengths: strengths ?? [],
      improvements: improvements ?? [],
    };
  }

  async scoreCandidateCV(
    pdfBuffer: Buffer,
    fileName: string,
    targetPosition: string = 'Vị trí ứng tuyển chung',
    jobContext?: JobDocument,
    userId?: string,
  ): Promise<any> {
    // 1. Check for existing score if userId and jobId are present
    if (userId && jobContext) {
      const existing = await this.findExistingScore(
        userId,
        (jobContext as any)._id.toString(),
        fileName,
      );
      if (existing) {
        this.logger.log('Tái sử dụng điểm số có sẵn cho ứng viên', {
          action: 'reuse_candidate_score',
          userId,
          jobTitle: jobContext.title,
        });
        return {
          ...existing.analysis,
          id: existing._id,
          reused: true,
        };
      }
    }

    const cvText = await this.parsePdf(pdfBuffer);

    // ── Auto-detect target position from CV if not explicitly provided ───
    // When no specific job is selected, extract the applicant's target role
    // from the CV title/headline (first 300 chars usually contains it).
    let resolvedPosition = targetPosition;
    if (!jobContext && targetPosition === 'Vị trí ứng tuyển chung') {
      const cvHead = cvText.slice(0, 400).toLowerCase();
      // Look for "REACT NATIVE DEVELOPER", "FRONTEND DEVELOPER", etc. in CV header
      const positionPatterns: Array<[RegExp, string]> = [
        [/react\s*native\s+developer/i,       'React Native Developer'],
        [/mobile\s+developer/i,                'Mobile Developer'],
        [/flutter\s+developer/i,               'Flutter Developer'],
        [/frontend\s+developer/i,              'Frontend Developer'],
        [/backend\s+developer/i,               'Backend Developer'],
        [/fullstack\s+developer/i,             'Fullstack Developer'],
        [/full.stack\s+developer/i,            'Fullstack Developer'],
        [/data\s+scientist/i,                  'Data Scientist'],
        [/machine\s+learning/i,                'Machine Learning Engineer'],
        [/devops\s+engineer/i,                 'DevOps Engineer'],
        [/ui\/ux\s+designer/i,                 'UI/UX Designer'],
        [/software\s+engineer/i,               'Software Engineer'],
        [/\b(intern|fresher|junior|senior)\b.*developer/i, 'Developer'],
      ];
      for (const [pattern, label] of positionPatterns) {
        if (pattern.test(cvHead)) {
          resolvedPosition = label;
          this.logger.log(`Auto-detected CV position: "${label}" from CV header`);
          break;
        }
      }
    }

    // ── AI Engine Local (không cần API key) ─────────────────────
    this.logger.log('Phân tích CV với AI Engine local (candidate)', {
      action: 'score_candidate_cv',
      targetPosition: resolvedPosition,
    });

    try {
      const aiResult = await this.aiEngine.analyzeCV({
        cvText,
        jobTitle: jobContext?.title ?? resolvedPosition,
        jobDescription: jobContext?.description,
        jobRequirements: jobContext?.requirements || [],
        jobTags: jobContext?.tags || [],
      });

      if (!aiResult.isValidCv) {
        throw new Error(aiResult.spamReason || 'Tài liệu không hợp lệ.');
      }

      const finalResult: any = {
        id: 'cv_score_' + Date.now(),
        fileName,
        scoredAt: new Date().toISOString(),
        ...aiResult,
      };

      if (userId) {
        const savedScore = await this.saveScore(
          userId,
          finalResult,
          jobContext ? 'candidate_self_score' : 'general_analysis',
          jobContext ? (jobContext as any)._id.toString() : undefined,
          fileName,
          pdfBuffer,
        );
        finalResult.id = savedScore._id.toString();
      }

      return finalResult;
    } catch (err) {
      const errMsg = (err as Error).message || '';
      // Re-throw validation errors (not AI Engine internal errors)
      if (errMsg && !errMsg.includes('AI Engine') && !errMsg.includes('Tài liệu không hợp lệ')) {
        throw err;
      }
      this.logger.fail('AI Engine thất bại, dùng KB fallback (candidate)', {
        error: errMsg,
      });
    }

    // ── Fallback: Local Knowledge Base Analysis ───────────────────
    const fallbackResult = this.evaluateCandidateLocalScore(
      cvText,
      targetPosition,
      fileName,
      jobContext,
    );
    const enrichedFallback = {
      ...fallbackResult,
      level_assessment: 'Junior',
      level_assessment_reason: 'Đánh giá tự động qua fallback cục bộ',
      recommended_roles: [targetPosition || 'Developer'],
      project_quality: 'Không thể phân tích sâu bằng local fallback',
      skill_analysis: { used_in_projects: [], listed_only: [] },
    };

    if (userId) {
      const savedScore = await this.saveScore(
        userId,
        enrichedFallback,
        jobContext ? 'candidate_self_score' : 'general_analysis',
        jobContext ? (jobContext as any)._id.toString() : undefined,
        fileName,
        pdfBuffer,
      );
      (fallbackResult as any).id = savedScore._id.toString();
    }
    return fallbackResult;
  }

  async getCandidatePdfBuffer(
    jobId: string,
    candidateId: string,
  ): Promise<Buffer | null> {
    try {
      const app = await this.applicationModel
        .findOne({
          jobId: jobId as any,
          candidateId: candidateId as any,
        })
        .exec();

      if (app) {
        // 0. Check the Application's own pdfBuffer first (for CVs uploaded during apply without AI scoring)
        if (app.pdfBuffer) return app.pdfBuffer;

        // 1. Try finding by cvId as ObjectId
        try {
          const score = await this.cvScoreModel.findById(app.cvId).exec();
          if (score && score.pdfBuffer) return score.pdfBuffer;
        } catch {}

        // 2. Try by cvUrl string matching app.cvId
        const scoreByUrl = await this.cvScoreModel
          .findOne({ cvUrl: app.cvId })
          .sort({ createdAt: -1 })
          .exec();
        if (scoreByUrl && scoreByUrl.pdfBuffer) return scoreByUrl.pdfBuffer;

        // 3. Try latest general score of this user
        const latestScore = await this.cvScoreModel
          .findOne({ userId: candidateId as any })
          .sort({ createdAt: -1 })
          .exec();
        if (latestScore && latestScore.pdfBuffer) return latestScore.pdfBuffer;
      }
      return null;
    } catch {
      return null;
    }
  }

  async checkCvAccessPermission(
    score: CvScoreDocument,
    user: any,
  ): Promise<boolean> {
    if (!user) return false;
    const userId = (user._id || user.id)?.toString();
    const userRole = user.role;

    // 1. Admin has absolute access
    if (userRole === 'admin') {
      return true;
    }

    // 2. Candidate who owns this CV has access
    if (score.userId && score.userId.toString() === userId) {
      return true;
    }

    // 3. Employer has access ONLY if the candidate applied to one of their jobs with this CV
    if (userRole === 'employer') {
      // Find all applications submitted by this CV's owner
      // where the CV matches this score's ID or URL
      const applications = await this.applicationModel
        .find({
          candidateId: score.userId,
          $or: [
            { aiScoreId: score._id },
            { cvId: score.cvUrl },
            { cvId: score._id.toString() },
          ],
        } as any)
        .populate('jobId')
        .exec();

      for (const app of applications) {
        const job = app.jobId as any;
        // Check if the job was posted by this employer
        if (job && job.employerId && job.employerId.toString() === userId) {
          return true; // Relationship match found! Access allowed.
        }
      }
    }

    return false;
  }

  async getHistory(userId: string) {
    // Chỉ trả về các bản ghi do chính ứng viên tạo ra (tự phân tích CV).
    // Loại bỏ 'employer_match' vì đây là điểm nhà tuyển dụng chấm, không phải phân tích của ứng viên.
    return this.cvScoreModel
      .find({
        userId: userId as any,
        type: { $in: ['candidate_self_score', 'general_analysis'] },
      })
      .populate('jobId', 'title companyName')
      .sort({ createdAt: -1 })
      .exec();
  }

  async getScoreById(id: string): Promise<CvScoreDocument | null> {
    return this.cvScoreModel.findById(id).exec();
  }

  async deleteScoreById(id: string): Promise<boolean> {
    const result = await this.cvScoreModel.findByIdAndDelete(id).exec();
    if (result) {
      this.logger.success('Xóa điểm số CV', {
        action: 'delete_score',
        scoreId: id,
      });
    } else {
      this.logger.fail('Xóa điểm số CV thất bại - không tìm thấy', {
        action: 'delete_score',
        scoreId: id,
      });
    }
    return !!result;
  }

  /**
   * Collapse decorative spaced-letter lines from PDF fonts.
   * e.g. "R E A C T  N AT I V E  D E V E L O P E R" → "REACT NATIVE DEVELOPER"
   * Applies per-line BEFORE lines are joined, so position titles are detectable.
   */
  private collapseSpacedLetters(line: string): string {
    if (!line || line.length === 0) return line;
    const tokens = line.trim().split(/\s+/);
    if (tokens.length < 4) return line;
    // Count tokens that are 1-2 chars (single letters or 2-char combos like "AT", "NG")
    const shortCount = tokens.filter((t) => t.length <= 2).length;
    if (shortCount / tokens.length < 0.55) return line;
    // Group consecutive short tokens (single chars) into words;
    // longer tokens act as word boundaries
    const groups: string[] = [];
    let buffer: string[] = [];
    for (const tok of tokens) {
      if (tok.length <= 2) {
        buffer.push(tok);
      } else {
        if (buffer.length > 0) {
          groups.push(buffer.join(''));
          buffer = [];
        }
        groups.push(tok);
      }
    }
    if (buffer.length > 0) groups.push(buffer.join(''));
    return groups.join(' ');
  }
}
