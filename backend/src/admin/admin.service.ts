import {
  uploadPolicy,
  validateMaxSize,
} from '../cv-scoring/services/cv-upload-policy';
import {
  categoryBreakdown,
  gradeBands,
  gradeFromScore,
  overallOf,
} from '../ai-engine/scoring/scoring-grade';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type QueryFilter } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import {
  Application,
  ApplicationDocument,
} from '../jobs/schemas/application.schema';
import {
  CvScore,
  CvScoreDocument,
} from '../cv-scoring/schemas/cv-score.schema';
import {
  Notification,
  NotificationDocument,
} from './schemas/notification.schema';
import { Settings, SettingsDocument } from './schemas/settings.schema';
import { AppLogger } from '../common/logger.service';
import { NotificationsGateway } from './gateways/notifications.gateway';

// Read old records without modifying their stored grade or scale.
const validScore = (field: string) => ({
  $and: [{ $isNumber: field }, { $gte: [field, 0] }, { $lte: [field, 100] }],
});
const scoreExpression = {
  $switch: {
    branches: [
      { case: validScore('$overall'), then: '$overall' },
      { case: validScore('$analysis.overall'), then: '$analysis.overall' },
      {
        case: validScore('$score'),
        then: {
          $cond: [
            { $lte: ['$score', 10] },
            { $multiply: ['$score', 10] },
            '$score',
          ],
        },
      },
    ],
    default: null,
  },
};
const gradeExpression = {
  $ifNull: [
    '$grade',
    '$analysis.grade',
    {
      $switch: {
        branches: gradeBands.map(({ min, grade }) => ({
          case: { $gte: [scoreExpression, min] },
          then: grade,
        })),
        default: null,
      },
    },
  ],
};

@Injectable()
export class AdminService {
  private readonly logger = AppLogger.forContext(AdminService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(Application.name)
    private applicationModel: Model<ApplicationDocument>,
    @InjectModel(CvScore.name) private cvScoreModel: Model<CvScoreDocument>,
    @InjectModel(Notification.name)
    private notificationModel: Model<NotificationDocument>,
    @InjectModel(Settings.name) private settingsModel: Model<SettingsDocument>,
    private notificationsGateway: NotificationsGateway,
  ) {}

  // ─── Dashboard ──────────────────────────────────────────────────────

  async getDashboardStats() {
    this.logger.log('Xem thống kê dashboard admin', {
      action: 'admin_dashboard',
    });
    const totalUsers = await this.userModel.countDocuments();
    const totalEmployers = await this.userModel.countDocuments({
      role: 'employer',
    });
    const totalCandidates = await this.userModel.countDocuments({
      role: 'candidate',
    });

    const totalJobs = await this.jobModel.countDocuments();
    const activeJobs = await this.jobModel.countDocuments({
      status: 'active',
    });
    const pendingJobsCount = await this.jobModel.countDocuments({
      status: 'pending',
    });
    const reportedJobs = await this.jobModel.countDocuments({
      status: 'reported',
    });

    const totalApplications = await this.applicationModel.countDocuments();
    const totalCvScores = await this.cvScoreModel.countDocuments();
    const pendingEmployers = await this.userModel.countDocuments({
      role: 'employer',
      status: 'pending',
    });

    const now = new Date();
    const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const newUsersThisMonth = await this.userModel.countDocuments({
      createdAt: { $gte: firstOfMonth },
    });

    // User growth (last 6 months)
    const userGrowth: any[] = [];
    for (let i = 5; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const candidates = await this.userModel.countDocuments({
        role: 'candidate',
        createdAt: { $gte: start, $lt: end },
      });
      const employers = await this.userModel.countDocuments({
        role: 'employer',
        createdAt: { $gte: start, $lt: end },
      });
      const monthNames = [
        'T1',
        'T2',
        'T3',
        'T4',
        'T5',
        'T6',
        'T7',
        'T8',
        'T9',
        'T10',
        'T11',
        'T12',
      ];
      userGrowth.push({
        month: `${monthNames[start.getMonth()]}/${start.getFullYear()}`,
        candidates,
        employers,
      });
    }

    // Jobs by category
    const jobsByCategory = await this.jobModel.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $project: { category: '$_id', count: 1, _id: 0 } },
      { $sort: { count: -1 } },
    ]);

    const [stats] = await this.cvScoreModel.aggregate<{
      average: number;
      counts: { _id: string; count: number }[];
    }>([
      { $match: { $expr: { $isNumber: scoreExpression } } },
      {
        $facet: {
          counts: [{ $group: { _id: gradeExpression, count: { $sum: 1 } } }],
          mean: [{ $group: { _id: null, value: { $avg: scoreExpression } } }],
        },
      },
      {
        $project: { counts: 1, average: { $arrayElemAt: ['$mean.value', 0] } },
      },
    ]);
    const scoreDistribution = gradeBands.map(({ grade, range }) => ({
      grade: grade + ' (' + range + ')',
      count: stats?.counts.find((group) => group._id === grade)?.count ?? 0,
    }));
    const avgCVScore = Math.round(stats?.average ?? 0);

    // Top locations
    const locationAgg = await this.jobModel
      .aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$location', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
      ])
      .exec();

    const topLocations = await Promise.all(
      (locationAgg || []).map(async (loc: any) => {
        const users = await this.userModel.countDocuments({
          role: 'employer',
          location: loc._id,
        });
        return { city: loc._id, jobs: loc.count, users };
      }),
    );

    // Recent activities
    const recentActivities = await this.getRecentActivities(6);

    return {
      overview: {
        totalUsers,
        newUsersThisMonth,
        totalEmployers,
        totalJobs,
        activeJobs,
        pendingJobs: pendingJobsCount,
        reportedJobs,
        pendingEmployers,
        totalApplications,
        totalCvScores,
        avgCVScore,
      },
      userGrowth,
      jobsByCategory: jobsByCategory.map((j: any) => ({
        ...j,
        pct: activeJobs > 0 ? Math.round((j.count / activeJobs) * 100) : 0,
      })),
      cvScoreDistribution: scoreDistribution.map((s) => ({
        ...s,
        pct:
          totalCvScores > 0 ? Math.round((s.count / totalCvScores) * 100) : 0,
      })),
      topLocations,
      recentActivities,
    };
  }

  async getRecentActivities(limit = 10) {
    const recent: any[] = [];

    // Recent user registrations
    const recentUsers = await this.userModel
      .find()
      .sort({ createdAt: -1 } as any)
      .limit(5)
      .exec();
    for (const u of recentUsers) {
      const roleLabel =
        u.role === 'employer'
          ? 'NTD'
          : u.role === 'admin'
            ? 'Quản trị viên'
            : 'Ứng viên';
      const typeLabel =
        u.role === 'employer'
          ? 'new_employer'
          : u.role === 'admin'
            ? 'new_admin'
            : 'new_user';
      const icon =
        u.role === 'employer' ? '🏢' : u.role === 'admin' ? '⚙️' : '👤';
      recent.push({
        type: typeLabel,
        message: `${roleLabel} mới: ${u.name}`,
        time: this.timeAgo((u as any).createdAt),
        icon,
        role: u.role,
      });
    }

    // Recent job posts
    const recentJobs = await this.jobModel
      .find()
      .sort({ createdAt: -1 } as any)
      .limit(5)
      .exec();
    for (const j of recentJobs) {
      recent.push({
        type: 'new_job',
        message: `Tin tuyển dụng mới: ${j.title}${j.status === 'pending' ? ' (chờ duyệt)' : ''}`,
        time: this.timeAgo((j as any).createdAt),
        icon: '📋',
      });
    }

    // Recent CV scores
    const recentScores = await this.cvScoreModel
      .find()
      .select('score overall analysis.overall createdAt')
      .sort({ createdAt: -1 })
      .limit(5)
      .exec();
    for (const s of recentScores) {
      recent.push({
        type: 'cv_score',
        message: `CV được chấm điểm: ${overallOf(s) ?? '—'}/100`,
        time: this.timeAgo(s.createdAt),
        icon: '✨',
      });
    }

    // Sort by time (newest first), then limit
    recent.sort((a, b) => {
      const timeA = this.parseTimeAgo(a.time);
      const timeB = this.parseTimeAgo(b.time);
      return timeB - timeA;
    });

    return recent.slice(0, limit).map((r, i) => ({ id: i + 1, ...r }));
  }

  // ─── Users ──────────────────────────────────────────────────────────

  async getUsers(params: {
    role?: string;
    status?: string;
    keyword?: string;
    page?: number;
    limit?: number;
  }): Promise<any> {
    this.logger.log('Xem danh sách người dùng', {
      action: 'admin_get_users',
      ...params,
    });
    const filter: any = {};
    if (params.role) filter.role = params.role;
    if (params.status) filter.status = params.status;
    if (params.keyword) {
      const kw = params.keyword;
      filter.$or = [
        { name: { $regex: kw, $options: 'i' } },
        { email: { $regex: kw, $options: 'i' } },
      ];
    }

    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.userModel
        .find(filter)
        .sort({ createdAt: -1 } as any)
        .skip(skip)
        .limit(limit)
        .exec(),
      this.userModel.countDocuments(filter),
    ]);

    // Enrich with additional stats
    const enriched = await Promise.all(
      data.map(async (u) => {
        const userObj = u.toObject ? u.toObject() : u;
        const { password, ...safeUser } = userObj;

        if (u.role === 'candidate') {
          const cvCount = await this.cvScoreModel.countDocuments({
            userId: u._id,
          } as any);
          const appliedJobs = await this.applicationModel.countDocuments({
            candidateId: u._id,
          } as any);
          return { id: u._id.toString(), ...safeUser, cvCount, appliedJobs };
        }

        if (u.role === 'employer') {
          const postedJobs = await this.jobModel.countDocuments({
            employerId: u._id,
          } as any);
          const employerJobs = await this.jobModel
            .find({ employerId: u._id } as any)
            .select('_id')
            .exec();
          const jobIds = employerJobs.map((j) => j._id);
          const totalApplicants = await this.applicationModel.countDocuments({
            jobId: { $in: jobIds },
          } as any);
          return {
            id: u._id.toString(),
            ...safeUser,
            postedJobs,
            totalApplicants,
          };
        }

        return { id: u._id.toString(), ...safeUser };
      }),
    );

    return { data: enriched, total, page, limit };
  }

  async getUser(id: string): Promise<any> {
    this.logger.log('Xem chi tiết người dùng', {
      action: 'admin_get_user',
      targetUserId: id,
    });
    const user = await this.userModel.findById(id).exec();
    if (!user) throw new NotFoundException('Không tìm thấy người dùng');
    const userObj = user.toObject ? user.toObject() : user;
    const { password, ...safeUser } = userObj;

    // Enrich with real-time stats from other collections
    if (user.role === 'candidate') {
      const cvCount = await this.cvScoreModel.countDocuments({
        userId: user._id,
      } as any);
      const appliedJobs = await this.applicationModel.countDocuments({
        candidateId: user._id,
      } as any);
      const savedJobs = (user.savedJobs || []).length;
      return {
        id: user._id.toString(),
        ...safeUser,
        cvCount,
        appliedJobs,
        savedJobs,
      };
    }

    if (user.role === 'employer') {
      const postedJobs = await this.jobModel.countDocuments({
        employerId: user._id,
      } as any);
      const employerJobs = await this.jobModel
        .find({ employerId: user._id } as any)
        .select('_id')
        .exec();
      const jobIds = employerJobs.map((j) => j._id);
      const totalApplicants = await this.applicationModel.countDocuments({
        jobId: { $in: jobIds },
      } as any);
      return {
        id: user._id.toString(),
        ...safeUser,
        postedJobs,
        totalApplicants,
      };
    }

    return { id: user._id.toString(), ...safeUser };
  }

  async updateUserStatus(id: string, status: string, reason = '') {
    const user = await this.userModel
      .findByIdAndUpdate(id, { status }, { new: true })
      .exec();
    if (!user) {
      this.logger.fail('Cập nhật trạng thái user thất bại - không tìm thấy', {
        action: 'admin_update_user_status',
        targetUserId: id,
        status,
      });
      throw new NotFoundException('Không tìm thấy người dùng');
    }
    this.logger.success('Cập nhật trạng thái user', {
      action: 'admin_update_user_status',
      targetUserId: id,
      status,
      reason: reason || 'none',
    });
    // Create notification for user status change
    const notif = await this.notificationModel.create({
      userId: id,
      title: 'Cập nhật trạng thái tài khoản',
      message: `Tài khoản của bạn đã được chuyển sang trạng thái: ${status}${reason ? `. Lý do: ${reason}` : ''}`,
      type: status === 'banned' ? 'warning' : 'info',
    } as any);
    this.notificationsGateway.emitNotificationCreated({
      id: (notif as any)._id.toString(),
      title: (notif as any).title,
      message: (notif as any).message,
      type: (notif as any).type,
      time: 'Vừa xong',
      unread: true,
    });
    return { success: true };
  }

  async deleteUser(id: string) {
    const user = await this.userModel.findByIdAndDelete(id).exec();
    if (!user) {
      this.logger.fail('Xóa user thất bại - không tìm thấy', {
        action: 'admin_delete_user',
        targetUserId: id,
      });
      throw new NotFoundException('Không tìm thấy người dùng');
    }
    this.logger.success('Xóa user', {
      action: 'admin_delete_user',
      targetUserId: id,
      name: user.name,
      email: user.email,
    });
    return { message: 'Đã xóa người dùng thành công' };
  }

  // ─── Jobs ────────────────────────────────────────────────────────────

  async getAdminJobs(params: {
    status?: string;
    keyword?: string;
    page?: number;
    limit?: number;
  }): Promise<any> {
    const filter: any = {};
    if (params.status) filter.status = params.status;
    if (params.keyword) {
      const kw = params.keyword;
      filter.$or = [
        { title: { $regex: kw, $options: 'i' } },
        { companyName: { $regex: kw, $options: 'i' } },
      ];
    }

    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.jobModel
        .find(filter)
        .sort({ createdAt: -1 } as any)
        .skip(skip)
        .limit(limit)
        .populate('employerId', 'name email')
        .exec(),
      this.jobModel.countDocuments(filter),
    ]);

    const enriched: any[] = data.map((j) => {
      const job = j.toObject ? j.toObject() : j;
      const employer = job.employerId as any;
      return {
        id: job._id,
        title: job.title,
        company: job.companyName,
        companyId: employer?._id,
        location: job.location,
        salary:
          job.salary ||
          (job.salaryMin
            ? `${job.salaryMin / 1000000} - ${job.salaryMax / 1000000} triệu`
            : 'Thỏa thuận'),
        level: job.level,
        type: job.type,
        category: job.category,
        status: job.status,
        featured: job.featured || false,
        views: job.views || 0,
        applied: job.applied || 0,
        postedAt: (job as any).createdAt,
        deadline: job.deadline,
        tags: job.tags || [],
        description: job.description,
        requirements: job.requirements,
        benefits: job.benefits,
      };
    });

    return { data: enriched, total, page, limit };
  }

  async updateJobStatus(id: string, status: string) {
    const job = await this.jobModel
      .findByIdAndUpdate(id, { status }, { new: true })
      .exec();
    if (!job) {
      this.logger.fail('Cập nhật trạng thái job thất bại', {
        action: 'admin_update_job_status',
        jobId: id,
        status,
      });
      throw new NotFoundException('Không tìm thấy công việc');
    }
    this.logger.success('Cập nhật trạng thái job', {
      action: 'admin_update_job_status',
      jobId: id,
      status,
      title: job.title,
    });

    // Notify employer about status change
    const notif = await this.notificationModel.create({
      userId: job.employerId,
      title: 'Cập nhật trạng thái tin tuyển dụng',
      message: `Tin tuyển dụng "${job.title}" đã được chuyển sang trạng thái: ${status}`,
      type:
        status === 'active'
          ? 'success'
          : status === 'rejected'
            ? 'warning'
            : 'info',
      jobId: String(job._id),
    } as any);
    this.notificationsGateway.emitNotificationCreated({
      id: (notif as any)._id.toString(),
      title: (notif as any).title,
      message: (notif as any).message,
      type: (notif as any).type,
      time: 'Vừa xong',
      unread: true,
      jobId: (notif as any).jobId,
    });

    return { success: true };
  }

  async toggleJobFeatured(id: string, featured: boolean) {
    const job = await this.jobModel
      .findByIdAndUpdate(id, { featured }, { new: true })
      .exec();
    if (!job) throw new NotFoundException('Không tìm thấy công việc');
    return { success: true, featured: job.featured };
  }

  async deleteJob(id: string) {
    const job = await this.jobModel.findByIdAndDelete(id).exec();
    if (!job) {
      this.logger.fail('Xóa job thất bại - không tìm thấy', {
        action: 'admin_delete_job',
        jobId: id,
      });
      throw new NotFoundException('Không tìm thấy công việc');
    }
    this.logger.success('Xóa job', {
      action: 'admin_delete_job',
      jobId: id,
      title: job.title,
    });
    return { message: 'Đã xóa tin tuyển dụng thành công' };
  }

  // ─── CV Scores ───────────────────────────────────────────────────────

  async getCVScores(params: {
    keyword?: string;
    grade?: string;
    page?: number;
    limit?: number;
  }) {
    const filter: QueryFilter<CvScoreDocument> = {};
    if (params.grade) {
      filter.$expr = { $eq: [gradeExpression, params.grade] };
    }
    if (params.keyword) {
      const term = params.keyword.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
      filter.$or = ['fileName', 'targetPosition', 'analysis.gradeLabel'].map(
        (field) => ({ [field]: { $regex: term, $options: 'i' } }),
      );
    }

    const page = Math.max(1, Math.trunc(Number(params.page)) || 1);
    const limit = Math.max(1, Math.trunc(Number(params.limit)) || 20);
    const skip = (page - 1) * limit;

    const [data, totals] = await Promise.all([
      this.cvScoreModel
        .find(filter)
        .select('-pdfBuffer')
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate<{ userId: UserDocument | null }>('userId', 'name email')
        .exec(),
      this.cvScoreModel.aggregate<{ total: number; average: number | null }>([
        { $match: filter },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            average: { $avg: scoreExpression },
          },
        },
      ]),
    ]);

    const enriched = data.map((score) => {
      const user = score.userId;
      const overallVal = overallOf(score);
      const categories = categoryBreakdown(score);
      const computedGrade =
        score.grade ||
        score.analysis?.grade ||
        (overallVal == null ? null : gradeFromScore(overallVal).grade);

      return {
        id: score._id,
        userId: user?._id,
        userName: user?.name || 'N/A',
        userEmail: user?.email || 'N/A',
        fileName: score.fileName || score.cvUrl || 'CV.pdf',
        overall: overallVal,
        grade: computedGrade,
        scoringMetadata: score.scoringMetadata,
        scoringVersion: score.scoringVersion,
        processingTime: score.scoringMetadata
          ? score.scoringMetadata.durationMs / 1000
          : null,
        targetPosition: score.targetPosition || '',
        scoredAt: score.createdAt,
        categories,
      };
    });

    return {
      data: enriched,
      total: totals[0]?.total ?? 0,
      average: totals[0]?.average ?? null,
      page,
      limit,
    };
  }

  async deleteCVScore(id: string) {
    const score = await this.cvScoreModel.findByIdAndDelete(id).exec();
    if (!score) {
      this.logger.fail('Xóa điểm CV thất bại - không tìm thấy', {
        action: 'admin_delete_cv_score',
        scoreId: id,
      });
      throw new NotFoundException('Không tìm thấy điểm CV');
    }
    this.logger.success('Xóa điểm CV', {
      action: 'admin_delete_cv_score',
      scoreId: id,
    });
    return { message: 'Đã xóa điểm CV thành công' };
  }

  // ─── Notifications ───────────────────────────────────────────────────

  async getNotifications(
    userId: string,
    params: { filter?: string; page?: number; limit?: number },
  ) {
    const query: any = {};
    // Admin can see all notifications, or filter by userId
    if (params.filter === 'unread') query.read = false;

    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const [data, total, unreadCount] = await Promise.all([
      this.notificationModel
        .find(query)
        .sort({ createdAt: -1 } as any)
        .skip(skip)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments(query),
      this.notificationModel.countDocuments({ read: false } as any),
    ]);

    return {
      data: data.map((n: any) => ({
        id: n._id,
        title: n.title,
        message: n.message,
        type: n.type,
        time: this.timeAgo(n.createdAt),
        unread: !n.read,
        jobId: n.jobId,
      })),
      total,
      unreadCount,
      page,
      limit,
    };
  }

  async markNotificationRead(id: string) {
    await this.notificationModel.findByIdAndUpdate(id, { read: true }).exec();
    this.logger.log('Đánh dấu thông báo đã đọc', {
      action: 'admin_mark_notification_read',
      notificationId: id,
    });
    this.notificationsGateway.emitNotificationRead(id);
    return { success: true };
  }

  async markAllNotificationsRead(userId: string) {
    const result = await this.notificationModel
      .updateMany({ read: false }, { read: true })
      .exec();
    this.logger.log('Đánh dấu tất cả thông báo đã đọc', {
      action: 'admin_mark_all_read',
      count: result.modifiedCount,
    });
    this.notificationsGateway.emitAllNotificationsRead();
    return { success: true };
  }

  async deleteNotification(id: string) {
    await this.notificationModel.findByIdAndDelete(id).exec();
    this.logger.log('Xóa thông báo', {
      action: 'admin_delete_notification',
      notificationId: id,
    });
    this.notificationsGateway.emitNotificationDeleted(id);
    return { success: true };
  }

  async createNotification(data: {
    userId?: string;
    title: string;
    message: string;
    type?: string;
    jobId?: string;
  }) {
    const created = await this.notificationModel.create({
      userId: data.userId,
      title: data.title,
      message: data.message,
      type: data.type || 'info',
      jobId: data.jobId,
    } as any);
    this.logger.success('Tạo thông báo mới', {
      action: 'admin_create_notification',
      notificationId: created._id.toString(),
      title: data.title,
    });
    this.notificationsGateway.emitNotificationCreated({
      id: created._id.toString(),
      title: created.title,
      message: created.message,
      type: created.type,
      time: 'Vừa xong',
      unread: true,
      jobId: created.jobId,
    });
    return created;
  }

  // ─── Settings ────────────────────────────────────────────────────────

  private readonly DEFAULT_SETTINGS = {
    site: {
      siteName: 'NexCV',
      siteUrl: 'https://nexcv.vn',
      contactEmail: 'support@nexcv.vn',
      contactPhone: '0901234567',
      maintenanceMode: false,
    },
    ai: {
      cvScoreEnabled: true,
      maxFileSizeMB: 10,
      supportedFormats: ['pdf', 'doc', 'docx'],
      processingTimeoutSec: 60,
      dailyScoreLimit: 5,
    },
    jobs: {
      requireApproval: true,
      maxJobsPerEmployer: 20,
      featuredJobPrice: 0,
      jobExpiryDays: 90,
      autoCloseExpired: true,
    },
    users: {
      emailVerificationRequired: false,
      employerVerificationRequired: true,
      maxSavedJobs: 50,
    },
    security: {
      passwordMinLength: 6,
      maxLoginAttempts: 5,
      sessionTimeoutMin: 60,
      mfaEnabled: false,
      rbacEnabled: false,
      auditLogEnabled: true,
    },
  };

  async getSettings() {
    const doc = await this.settingsModel.findOne({ key: 'global' }).exec();
    if (!doc) return { ...this.DEFAULT_SETTINGS };

    // Merge DB values over defaults so new sections always have defaults
    return {
      site: { ...this.DEFAULT_SETTINGS.site, ...(doc.site as any) },
      ai: { ...this.DEFAULT_SETTINGS.ai, ...doc.ai, ...uploadPolicy(doc.ai) },
      jobs: { ...this.DEFAULT_SETTINGS.jobs, ...(doc.jobs as any) },
      users: { ...this.DEFAULT_SETTINGS.users, ...(doc.users as any) },
      security: { ...this.DEFAULT_SETTINGS.security, ...(doc.security as any) },
    };
  }

  async updateSettings(section: string, data: Record<string, unknown>) {
    if (section === 'ai') validateMaxSize(data);
    this.logger.success('Cập nhật cài đặt hệ thống', {
      action: 'admin_update_settings',
      section,
    });

    // Upsert — update the specific section in the global document
    await this.settingsModel
      .updateOne(
        { key: 'global' },
        { $set: { [section]: data } },
        { upsert: true },
      )
      .exec();

    // Return full updated settings
    return this.getSettings();
  }

  // ─── Helpers ─────────────────────────────────────────────────────────

  private timeAgo(date: Date): string {
    const now = new Date();
    const diffMs = now.getTime() - new Date(date).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return 'Vừa xong';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} phút trước`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} giờ trước`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 30) return `${diffDay} ngày trước`;
    return `${Math.floor(diffDay / 30)} tháng trước`;
  }

  private parseTimeAgo(timeStr: string): number {
    const now = Date.now();
    if (timeStr === 'Vừa xong') return now;
    const min = timeStr.match(/(\d+) phút/);
    if (min) return now - parseInt(min[1]) * 60000;
    const hour = timeStr.match(/(\d+) giờ/);
    if (hour) return now - parseInt(hour[1]) * 3600000;
    const day = timeStr.match(/(\d+) ngày/);
    if (day) return now - parseInt(day[1]) * 86400000;
    return now;
  }
}
