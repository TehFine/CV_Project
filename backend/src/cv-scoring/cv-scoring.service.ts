import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isObjectIdOrHexString } from 'mongoose';
import { JobDocument } from '../jobs/schemas/job.schema';
import { CvScore, CvScoreDocument } from './schemas/cv-score.schema';
import { ApplicationDocument } from '../jobs/schemas/application.schema';
import { NotificationsGateway } from '../admin/gateways/notifications.gateway';
import { AppLogger } from '../common/logger.service';
import { Settings, SettingsDocument } from '../admin/schemas/settings.schema';
import {
  AiEngineService,
  type AiEngineResult,
} from '../ai-engine/ai-engine.service';
import {
  CvDocumentParser,
  documentMime,
} from './services/cv-document-parser.service';
import { scoreIdentity } from './services/score-identity';

export type ScoreActor = { _id: { toString(): string }; role: string };
type ScoreInput = {
  buffer: Buffer;
  fileName: string;
  userId?: string;
  job?: JobDocument;
  type: 'general_analysis' | 'candidate_self_score' | 'employer_match';
  targetPosition?: string;
};
type Analysis = AiEngineResult & {
  id: string;
  fileName: string;
  scoredAt: string;
  reused?: boolean;
};

@Injectable()
export class CvScoringService {
  private readonly logger = AppLogger.forContext(CvScoringService.name);
  private readonly inFlight = new Map<string, Promise<Analysis>>();
  private readonly candidateTasks = new Map<string, Promise<Analysis>>();

  constructor(
    @InjectModel(CvScore.name) private cvScoreModel: Model<CvScoreDocument>,
    @InjectModel('Application')
    private applicationModel: Model<ApplicationDocument>,
    @InjectModel(Settings.name) private settingsModel: Model<SettingsDocument>,
    private notificationsGateway: NotificationsGateway,
    private readonly aiEngine: AiEngineService,
    private readonly parser: CvDocumentParser,
  ) {}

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
      const ai = doc.ai || {};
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
        userId,
        type: { $in: ['candidate_self_score', 'general_analysis'] },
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

  private async score(input: ScoreInput): Promise<Analysis> {
    const identity = scoreIdentity(
      input.buffer,
      input.job,
      input.targetPosition,
    );
    if (!input.userId) return this.analyzeAndStore(input, identity);

    // Two browser submissions can arrive before the first save is visible.
    // Use the same tenant, job and content scope as the persisted lookup.
    const key = JSON.stringify([
      input.userId,
      input.job?._id,
      input.type,
      identity,
    ]);
    const pending = this.inFlight.get(key);
    if (pending) {
      const result = await pending;
      return { ...result, fileName: input.fileName, reused: true };
    }
    // Serialize allowance checks and writes per candidate, including different
    // files submitted in parallel. A failed upload must not block the next one.
    const candidate =
      input.type === 'employer_match' ? undefined : input.userId;
    const previous = candidate && this.candidateTasks.get(candidate);
    const analyze = () => this.analyzeAndStore(input, identity);
    const task = previous ? previous.then(analyze, analyze) : analyze();
    if (candidate) this.candidateTasks.set(candidate, task);
    this.inFlight.set(key, task);
    try {
      return await task;
    } finally {
      this.inFlight.delete(key);
      if (candidate && this.candidateTasks.get(candidate) === task)
        this.candidateTasks.delete(candidate);
    }
  }

  private async analyzeAndStore(
    input: ScoreInput,
    identity: ReturnType<typeof scoreIdentity>,
  ): Promise<Analysis> {
    const { buffer, fileName, userId, job, type, targetPosition } = input;
    const jobId = job?._id?.toString();
    if (userId) {
      const existing = await this.cvScoreModel
        .findOne({
          userId,
          jobId: jobId ?? null,
          type,
          ...identity,
          'analysis.isValidCv': true,
          'scoringMetadata.fallbackUsed': false,
          overall: { $gte: 0, $lte: 100 },
        })
        .select('analysis')
        .sort({ createdAt: -1 })
        .exec();
      if (existing?.analysis) {
        return {
          ...(existing.analysis as Analysis),
          fileName,
          id: existing._id.toString(),
          reused: true,
        };
      }
      // Returning an existing successful analysis consumes no daily allowance.
      if (type !== 'employer_match') {
        const limit = await this.checkDailyScoreLimit(userId);
        if (!limit.allowed) {
          throw new BadRequestException(
            'Bạn đã đạt giới hạn ' +
              limit.limit +
              ' lượt chấm điểm CV trong ngày hôm nay.',
          );
        }
      }
    }
    const { text, mimeType } = await this.parser.parse(
      buffer,
      fileName || undefined,
    );
    const analysis = await this.aiEngine.analyzeCV({
      cvText: text,
      jobTitle: job?.title || targetPosition,
      jobDescription: job?.description,
      jobRequirements: job?.requirements,
      jobTags: job?.tags,
    });
    if (!analysis.isValidCv)
      throw new BadRequestException(
        analysis.spamReason || 'Tài liệu không hợp lệ.',
      );
    const result = {
      ...analysis,
      fileName: fileName || 'CV',
      scoredAt: new Date().toISOString(),
      id: 'cv_score_' + Date.now(),
    };
    if (userId) {
      const record = new this.cvScoreModel({
        userId,
        jobId,
        type,
        ...identity,
        fileName: result.fileName,
        cvUrl: result.fileName,
        mimeType,
        pdfBuffer: buffer,
        targetPosition:
          job?.title || targetPosition || analysis.scoringMetadata?.role,
        overall: analysis.overall,
        score: analysis.overall,
        grade: analysis.grade,
        gradeLabel: analysis.gradeLabel,
        scoringMetadata: analysis.scoringMetadata,
      });
      result.id = record._id.toString();
      record.analysis = result;
      await record.save();
      try {
        this.notificationsGateway.emitDashboardUpdateNeeded();
      } catch {
        this.logger.warn('Không thể cập nhật dashboard sau khi lưu kết quả.');
      }
    }
    this.logger.log('Đã chấm CV', {
      version: analysis.scoringVersion,
      score: analysis.overall,
      fallback: analysis.scoringMetadata?.fallbackUsed,
      duration: analysis.scoringMetadata?.durationMs,
    });
    return result;
  }

  scoreCandidateCV(
    buffer: Buffer,
    fileName: string,
    targetPosition?: string,
    job?: JobDocument,
    userId?: string,
  ) {
    return this.score({
      buffer,
      fileName,
      targetPosition,
      job,
      userId,
      type: job ? 'candidate_self_score' : 'general_analysis',
    });
  }

  async scoreCV(
    job: JobDocument,
    candidateId?: string,
    file?: Express.Multer.File,
  ) {
    const application = candidateId
      ? await this.applicationModel
          .findOne({
            jobId: job._id,
            candidateId,
          })
          .exec()
      : null;
    if (candidateId && !application)
      throw new NotFoundException('Không tìm thấy đơn ứng tuyển.');
    const source = file
      ? { buffer: file.buffer, fileName: file.originalname }
      : application
        ? await this.applicationDocument(application)
        : null;
    if (!source)
      throw new BadRequestException(
        'Không tìm thấy CV. Vui lòng tải lên tài liệu mới.',
      );
    const result = await this.score({
      ...source,
      job,
      userId: candidateId,
      type: 'employer_match',
    });
    if (application) {
      const scoreFromUpload =
        !!file && !application.pdfBuffer?.equals(file.buffer);
      await this.applicationModel
        .updateOne(
          { _id: application._id },
          { aiScoreId: result.id, scoreFromUpload },
        )
        .exec();
    }
    return { ...result, score: Math.max(1, Math.round(result.overall / 10)) };
  }

  private async applicationDocument(
    app: Pick<
      ApplicationDocument,
      | 'pdfBuffer'
      | 'fileName'
      | 'cvId'
      | 'aiScoreId'
      | 'candidateId'
      | 'scoreFromUpload'
    >,
  ) {
    if (app.pdfBuffer) {
      const legacyName = /\.(pdf|docx?)$/i.test(app.cvId) ? app.cvId : '';
      return { buffer: app.pdfBuffer, fileName: app.fileName || legacyName };
    }
    // A stored CV must be the one selected for this application, never the latest
    // unrelated upload with the same filename.
    const id = isObjectIdOrHexString(app.cvId)
      ? app.cvId
      : app.scoreFromUpload
        ? null
        : app.aiScoreId;
    if (!id) return null;
    const score = await this.cvScoreModel
      .findOne({ _id: id, userId: app.candidateId })
      .exec();
    if (!score?.pdfBuffer) return null;
    return { buffer: score.pdfBuffer, fileName: score.fileName || '' };
  }

  async viewApplication(id: string, user: ScoreActor) {
    const app = await this.applicationModel
      .findById(id)
      .populate<{ jobId: JobDocument }>('jobId')
      .exec();
    if (!app) throw new NotFoundException('Không tìm thấy đơn ứng tuyển.');
    if (
      user.role !== 'admin' &&
      String(app.jobId?.employerId) !== String(user._id) &&
      String(app.candidateId) !== String(user._id)
    )
      throw new ForbiddenException();
    const source = await this.applicationDocument(app);
    if (!source) throw new NotFoundException('Không tìm thấy CV.');
    return { buffer: source.buffer, mimeType: documentMime(source.buffer) };
  }

  async getHistory(userId: string) {
    return this.cvScoreModel
      .find({
        userId,
        type: { $in: ['candidate_self_score', 'general_analysis'] },
      })
      .select('-pdfBuffer -cvHash -jobHash')
      .populate('jobId', 'title companyName')
      .sort({ createdAt: -1 })
      .exec();
  }

  async getScoreById(id: string, user: ScoreActor, includeFile = false) {
    const query = this.cvScoreModel.findById(id);
    if (!includeFile) query.select('-pdfBuffer -cvHash -jobHash');
    const score = await query.exec();
    if (!score)
      throw new NotFoundException('Không tìm thấy kết quả chấm điểm CV');
    if (
      user.role === 'admin' ||
      (score.type !== 'employer_match' &&
        String(score.userId) === String(user._id))
    )
      return score;
    if (user.role === 'employer') {
      const apps = await this.applicationModel
        .find({
          candidateId: score.userId,
          $or: [{ aiScoreId: score._id }, { cvId: score._id.toString() }],
        })
        .populate<{ jobId: JobDocument }>('jobId')
        .exec();
      if (
        apps.some((app) => String(app.jobId?.employerId) === String(user._id))
      )
        return score;
    }
    throw new ForbiddenException();
  }

  async deleteScoreById(id: string, user: ScoreActor): Promise<boolean> {
    const owner =
      user.role === 'admin'
        ? {}
        : {
            userId: user._id.toString(),
            type: { $in: ['general_analysis', 'candidate_self_score'] },
          };
    return !!(await this.cvScoreModel
      .findOneAndDelete({ _id: id, ...owner })
      .exec());
  }
}
