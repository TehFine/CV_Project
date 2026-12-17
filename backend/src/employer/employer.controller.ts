import {
  Controller,
  Get,
  UseGuards,
  Param,
  Body,
  Patch,
  Request,
  Delete,
  Post,
} from '@nestjs/common';
import type { Types } from 'mongoose';
import { EmployerService } from './employer.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  UpdateApplicationStatusDto,
  BulkDeleteApplicationsDto,
} from './dto/employer.dto';

type EmployerRequest = { user: { _id: Types.ObjectId; role: string } };

function owner(req: EmployerRequest) {
  return req.user.role === 'admin' ? null : req.user._id;
}

@Controller('employer')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('employer', 'admin')
export class EmployerController {
  constructor(private readonly employerService: EmployerService) {}

  @Get('dashboard/stats')
  getDashboardStats(@Request() req: EmployerRequest) {
    return this.employerService.getDashboardStats(req.user._id);
  }

  @Get('jobs')
  getJobs(@Request() req: EmployerRequest) {
    return this.employerService.getJobs(req.user._id);
  }

  @Get('jobs/:id')
  getJob(@Param('id') id: string, @Request() req: EmployerRequest) {
    return this.employerService.getJob(id, owner(req));
  }

  @Get('jobs/:id/applications')
  getApplications(@Param('id') id: string, @Request() req: EmployerRequest) {
    return this.employerService.getApplications(id, owner(req));
  }

  @Patch('applications/:id/status')
  updateStatus(
    @Param('id') id: string,
    @Request() req: EmployerRequest,
    @Body() updateStatusDto: UpdateApplicationStatusDto,
  ) {
    return this.employerService.updateApplicationStatus(
      id,
      updateStatusDto.status,
      owner(req),
    );
  }

  @Delete('applications/:id')
  deleteApplication(@Param('id') id: string, @Request() req: EmployerRequest) {
    return this.employerService.deleteApplication(id, owner(req));
  }

  @Post('applications/bulk-delete')
  bulkDeleteApplications(
    @Request() req: EmployerRequest,
    @Body() bulkDeleteDto: BulkDeleteApplicationsDto,
  ) {
    return this.employerService.bulkDeleteApplications(
      bulkDeleteDto.ids,
      owner(req),
    );
  }

  @Get('candidates/:id/profile')
  getCandidateProfile(
    @Param('id') id: string,
    @Request() req: EmployerRequest,
  ) {
    return this.employerService.getCandidateProfile(id, owner(req));
  }
}
