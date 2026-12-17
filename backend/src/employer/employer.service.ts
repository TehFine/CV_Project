import {
  categoryBreakdown,
  overallOf,
} from '../ai-engine/scoring/scoring-grade';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { jobHash } from '../cv-scoring/services/score-identity';
import { scoringVersion } from '../ai-engine/scoring/scoring.types';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import {
  Application,
  ApplicationDocument,
} from '../jobs/schemas/application.schema';
import type { CvScoreDocument } from '../cv-scoring/schemas/cv-score.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AppLogger } from '../common/logger.service';

@Injectable()
export class EmployerService {
  private readonly logger = AppLogger.forContext(EmployerService.name);

  constructor(
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel('Application')
    private applicationModel: Model<ApplicationDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
  ) {}

  private mapJobToFrontend(job: JobDocument) {
    return {
      id: job._id.toString(),
      title: job.title,
      companyName: job.companyName,
      location: job.location,
      job_type: (job.type || 'full-time').toLowerCase(),
      level: (job.level || 'junior').toLowerCase(),
      salary_min: job.salaryMin || 0,
      salary_max: job.salaryMax || 0,
      required_skills: job.tags || [],
      status: job.status || 'active',
      view_count: job.views || 0,
      application_count: job.applied || 0,
      created_at: job.createdAt,
      updated_at: job.updatedAt,
    };
  }

  async getDashboardStats(employerId: Types.ObjectId) {
    this.logger.log('Xem thống kê dashboard', {
      userId: employerId.toString(),
      action: 'view_dashboard',
    });
    const filter = { employerId };
    const totalJobs = await this.jobModel.countDocuments(filter);

    const employerJobs = await this.jobModel
      .find(filter)
      .select('_id views')
      .exec();
    const jobIds = employerJobs.map((j) => j._id);
    const totalViews = employerJobs.reduce((sum, j) => sum + (j.views || 0), 0);

    const appFilter = {
      jobId: { $in: jobIds },
      isArchivedByEmployer: { $ne: true },
    };
    const totalApps = await this.applicationModel.countDocuments(appFilter);
    const pendingApps = await this.applicationModel.countDocuments({
      ...appFilter,
      status: 'pending',
    });
    const reviewingApps = await this.applicationModel.countDocuments({
      ...appFilter,
      status: 'reviewing',
    });
    const interviewApps = await this.applicationModel.countDocuments({
      ...appFilter,
      status: 'interview',
    });
    const offeredApps = await this.applicationModel.countDocuments({
      ...appFilter,
      status: 'offered',
    });
    const rejectedApps = await this.applicationModel.countDocuments({
      ...appFilter,
      status: 'rejected',
    });

    const applicationsChart: { date: string; count: number }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(now.getDate() - i);
      d.setHours(0, 0, 0, 0);

      const start = new Date(d);
      const end = new Date(d);
      end.setDate(d.getDate() + 1);

      const count = await this.applicationModel.countDocuments({
        jobId: { $in: jobIds },
        createdAt: { $gte: start, $lt: end },
        isArchivedByEmployer: { $ne: true },
      });

      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      applicationsChart.push({
        date: `${day}/${month}`,
        count: count,
      });
    }

    return {
      total_jobs: totalJobs,
      active_jobs: await this.jobModel.countDocuments({
        ...filter,
        status: 'active',
      }),
      total_applications: totalApps,
      pending_applications: pendingApps,
      total_views: totalViews,
      applications_chart: applicationsChart,
      status_breakdown: {
        pending: pendingApps,
        reviewing: reviewingApps,
        interview: interviewApps,
        offered: offeredApps,
        rejected: rejectedApps,
      },
    };
  }

  async getJobs(employerId: Types.ObjectId) {
    const filter = { employerId };
    const jobs = await this.jobModel.find(filter).exec();
    const jobIds = jobs.map((j) => j._id);

    // Count visible (non-archived) applications per job
    const counts = await this.applicationModel.aggregate<{
      _id: Types.ObjectId;
      count: number;
    }>([
      {
        $match: { jobId: { $in: jobIds }, isArchivedByEmployer: { $ne: true } },
      },
      { $group: { _id: '$jobId', count: { $sum: 1 } } },
    ]);
    const countMap: Record<string, number> = {};
    for (const c of counts) countMap[c._id.toString()] = c.count;

    return {
      data: jobs.map((j) => ({
        ...this.mapJobToFrontend(j),
        application_count: countMap[j._id.toString()] ?? 0,
      })),
    };
  }

  private async ownedJob(id: string, employerId: Types.ObjectId | null) {
    const job = await this.jobModel
      .findOne({ _id: id, ...(employerId === null ? {} : { employerId }) })
      .exec();
    if (!job) throw new NotFoundException('Không tìm thấy công việc');
    return job;
  }

  private async applicationScope(employerId: Types.ObjectId | null) {
    if (employerId === null) return {};
    const jobIds = await this.jobModel.distinct('_id', { employerId }).exec();
    return { jobId: { $in: jobIds } };
  }

  async getJob(id: string, employerId: Types.ObjectId | null) {
    const job = await this.ownedJob(id, employerId);
    return {
      ...this.mapJobToFrontend(job),
      description: job.description,
      companyName: job.companyName,
      category: job.category,
      requirements: job.requirements?.join('\n'),
      benefits: job.benefits?.join('\n'),
      expired_at: job.deadline,
    };
  }

  async getApplications(jobId: string, employerId: Types.ObjectId | null) {
    const job = await this.ownedJob(jobId, employerId);
    const currentJobHash = jobHash(job);
    const apps = await this.applicationModel
      .find({ jobId: job._id, isArchivedByEmployer: { $ne: true } })
      .populate<{ candidateId: UserDocument | null }>(
        'candidateId',
        'name email',
      )
      .select('-pdfBuffer')
      .populate<{ aiScoreId: CvScoreDocument | null }>(
        'aiScoreId',
        '-pdfBuffer',
      )
      .sort({ createdAt: -1 })
      .exec();

    const data = apps.map((app) => {
      const seeker = app.candidateId;
      const aiScore = app.aiScoreId;

      const overall = aiScore ? overallOf(aiScore) : null;
      const breakdown = aiScore ? categoryBreakdown(aiScore) : {};

      return {
        id: app._id,
        job_id: app.jobId,
        seeker_id: seeker?._id,
        resume_id: app.cvId,
        status: app.status,
        cover_letter: app.coverLetter,
        applied_at: app.createdAt,
        updated_at: app.updatedAt,
        seeker: {
          id: seeker?._id,
          full_name: seeker?.name || 'Ứng viên ẩn danh',
          email: seeker?.email || 'no-email@email.com',
          avatar_url: null,
        },
        resume: {
          title: app.fileName || app.cvId || 'CV',
          pdf_url: '/api/cv-scoring/application/' + app._id.toString(),
        },
        ai_score:
          aiScore && overall !== null
            ? {
                is_outdated:
                  aiScore.scoringVersion !== scoringVersion() ||
                  aiScore.jobHash !== currentJobHash,
                overall_score: overall,
                employer_upload: app.scoreFromUpload
                  ? { score_id: aiScore._id, title: aiScore.fileName || 'CV' }
                  : null,
                breakdown,
                analysis: aiScore.analysis || {},
                review:
                  aiScore.analysis?.review || aiScore.analysis?.feedback || '',
              }
            : null,
      };
    });

    return { data };
  }

  async updateApplicationStatus(
    appId: string,
    status: string,
    employerId: Types.ObjectId | null,
  ) {
    const scope = await this.applicationScope(employerId);
    const app = await this.applicationModel
      .findOne({ _id: appId, ...scope })
      .select('-pdfBuffer')
      .exec();
    if (!app) {
      this.logger.fail('Cập nhật trạng thái hồ sơ thất bại - không tìm thấy', {
        action: 'update_status',
        applicationId: appId,
        status,
      });
      throw new NotFoundException('Không tìm thấy hồ sơ');
    }
    const oldStatus = app.status;
    app.status = status;
    await app.save();
    this.logger.success('Cập nhật trạng thái hồ sơ', {
      action: 'update_status',
      applicationId: appId,
      from: oldStatus,
      to: status,
      candidateId: app.candidateId?.toString(),
    });
    return { success: true };
  }

  async deleteApplication(appId: string, employerId: Types.ObjectId | null) {
    const scope = await this.applicationScope(employerId);
    const app = await this.applicationModel
      .findOne({ _id: appId, ...scope })
      .select('-pdfBuffer')
      .exec();
    if (!app) {
      this.logger.fail('Xóa hồ sơ thất bại - không tìm thấy', {
        action: 'delete_application',
        applicationId: appId,
      });
      throw new NotFoundException('Không tìm thấy hồ sơ');
    }

    // Nếu chưa archive, ta sẽ archive và giảm số lượng applied của job đi 1
    if (!app.isArchivedByEmployer) {
      await this.jobModel
        .findByIdAndUpdate(app.jobId, { $inc: { applied: -1 } })
        .exec();
      app.isArchivedByEmployer = true;
      app.status = 'rejected';
      await app.save();
    }

    this.logger.success('Xóa (lưu trữ) hồ sơ ứng tuyển', {
      action: 'delete_application',
      applicationId: appId,
      candidateId: app.candidateId?.toString(),
    });
    return { success: true };
  }

  async getCandidateProfile(
    candidateId: string,
    employerId: Types.ObjectId | null,
  ) {
    if (employerId !== null) {
      const scope = await this.applicationScope(employerId);
      if (!(await this.applicationModel.exists({ candidateId, ...scope })))
        throw new NotFoundException('Không tìm thấy ứng viên');
    }
    const user = await this.userModel
      .findById(candidateId)
      .select('-password')
      .exec();
    if (!user) throw new NotFoundException('Không tìm thấy ứng viên');
    return {
      full_name: user.name || 'Ứng viên ẩn danh',
      email: user.email || '',
      phone: user.phone || '',
      location: user.location || '',
      title: user.title || '',
      bio: user.bio || '',
      skills: user.skills || [],
      avatar_url: user.avatar || null,
    };
  }

  async bulkDeleteApplications(
    ids: string[],
    employerId: Types.ObjectId | null,
  ) {
    const scope = await this.applicationScope(employerId);
    const query = { _id: { $in: ids }, ...scope };
    const apps = await this.applicationModel
      .find(query)
      .select('jobId isArchivedByEmployer')
      .exec();
    if (apps.length !== new Set(ids).size)
      throw new NotFoundException('Không tìm thấy hồ sơ');
    const appsToArchive = apps.filter((app) => !app.isArchivedByEmployer);

    // Tính số lượng cần trừ cho mỗi job
    const jobCounts: Record<string, number> = {};
    for (const app of appsToArchive) {
      const jid = app.jobId.toString();
      jobCounts[jid] = (jobCounts[jid] || 0) + 1;
    }

    const result = await this.applicationModel
      .updateMany(
        { ...query, isArchivedByEmployer: { $ne: true } },
        { $set: { status: 'rejected', isArchivedByEmployer: true } },
      )
      .exec();

    // Giảm số lượng applied của các job tương ứng
    for (const [jid, count] of Object.entries(jobCounts)) {
      await this.jobModel
        .findByIdAndUpdate(jid, { $inc: { applied: -count } })
        .exec();
    }

    this.logger.success('Xóa (lưu trữ) hàng loạt hồ sơ', {
      action: 'bulk_delete_applications',
      count: result.modifiedCount,
      ids,
    });
    return { success: true };
  }
}
