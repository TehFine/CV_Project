import { cvUploadOptions, uploadPolicy } from './services/cv-upload-policy';
import {
  Controller,
  Post,
  Param,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  Body,
  UseGuards,
  Req,
  Get,
  Res,
  Delete,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CvScoringService, type ScoreActor } from './cv-scoring.service';
import { JobsService } from '../jobs/jobs.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { Response } from 'express';
import {
  documentMime,
  validateUpload,
} from './services/cv-document-parser.service';

import { isObjectIdOrHexString } from 'mongoose';

type AuthenticatedRequest = { user: ScoreActor };

function validId(id: string) {
  if (!isObjectIdOrHexString(id))
    throw new BadRequestException('Mã hồ sơ hoặc công việc không hợp lệ.');
  return id;
}

@Controller('cv-scoring')
@UseGuards(JwtAuthGuard)
export class CvScoringController {
  constructor(
    private readonly cvScoringService: CvScoringService,
    private readonly jobsService: JobsService,
  ) {}

  private async validateAiEnabled() {
    const settings = await this.cvScoringService.getAiSettings();
    if (!settings.cvScoreEnabled)
      throw new BadRequestException('Tính năng chấm điểm CV hiện đang bị tắt.');
    return settings;
  }

  @Get('upload-policy')
  async getUploadPolicy() {
    const settings = await this.cvScoringService.getAiSettings();
    return {
      ...uploadPolicy(settings),
      cvScoreEnabled: settings.cvScoreEnabled,
    };
  }

  @Get('view/:id')
  async viewCv(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const score = await this.cvScoringService.getScoreById(
      validId(id),
      req.user,
      true,
    );
    if (!score.pdfBuffer)
      throw new NotFoundException('Không tìm thấy file CV.');
    res
      .set('Cache-Control', 'private, no-store')
      .type(score.mimeType || documentMime(score.pdfBuffer))
      .send(score.pdfBuffer);
  }

  @Get('application/:id')
  async viewApplication(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const document = await this.cvScoringService.viewApplication(
      validId(id),
      req.user,
    );
    res
      .set('Cache-Control', 'private, no-store')
      .type(document.mimeType)
      .send(document.buffer);
  }

  @Post('score/:jobId')
  @UseInterceptors(FileInterceptor('cv', cvUploadOptions))
  async scoreCv(
    @Param('jobId') jobId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: AuthenticatedRequest,
    @Body('candidateId') candidateId?: string,
  ) {
    const settings = await this.validateAiEnabled();
    const job = await this.jobsService.findForScoring(validId(jobId));
    if (
      req.user.role !== 'admin' &&
      (req.user.role !== 'employer' ||
        String(job.employerId) !== String(req.user._id))
    )
      throw new ForbiddenException();
    if (file) validateUpload(file, settings);
    if (candidateId) validId(candidateId);
    const data = await this.cvScoringService.scoreCV(job, candidateId, file);
    return { success: true, data };
  }

  @Post('candidate-score')
  @UseInterceptors(FileInterceptor('cv', cvUploadOptions))
  async scoreCandidateCv(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: AuthenticatedRequest,
    @Body('target_position') targetPosition?: string,
    @Body('jobId') jobId?: string,
  ) {
    if (req.user.role !== 'candidate') throw new ForbiddenException();
    if (targetPosition !== undefined && typeof targetPosition !== 'string') {
      throw new BadRequestException('Vị trí ứng tuyển không hợp lệ.');
    }
    const settings = await this.validateAiEnabled();
    if (!file) throw new BadRequestException('Vui lòng tải lên file CV');
    validateUpload(file, settings);
    const userId = String(req.user._id);
    const job = jobId
      ? await this.jobsService.findForScoring(validId(jobId))
      : undefined;
    return this.cvScoringService.scoreCandidateCV(
      file.buffer,
      file.originalname,
      targetPosition,
      job,
      userId,
    );
  }

  @Get('history')
  getHistory(@Req() req: AuthenticatedRequest) {
    return this.cvScoringService.getHistory(String(req.user._id));
  }

  @Get('scores/:id')
  getScoreById(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.cvScoringService.getScoreById(validId(id), req.user);
  }

  @Delete('scores/:id')
  async deleteScoreById(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    if (!(await this.cvScoringService.deleteScoreById(validId(id), req.user))) {
      throw new NotFoundException('Không tìm thấy kết quả chấm điểm CV');
    }
    return { message: 'Đã xóa kết quả chấm điểm CV thành công' };
  }
}
