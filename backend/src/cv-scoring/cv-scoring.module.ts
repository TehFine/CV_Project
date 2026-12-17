import { CvDocumentParser } from './services/cv-document-parser.service';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { CvScoringService } from './cv-scoring.service';
import { CvScoringController } from './cv-scoring.controller';
import { JobsModule } from '../jobs/jobs.module';
import { AdminModule } from '../admin/admin.module';
import { CvScore, CvScoreSchema } from './schemas/cv-score.schema';
import { ApplicationSchema } from '../jobs/schemas/application.schema';
import { Settings, SettingsSchema } from '../admin/schemas/settings.schema';
import { AiEngineModule } from '../ai-engine/ai-engine.module';

@Module({
  imports: [
    ConfigModule,
    JobsModule,
    AdminModule,
    AiEngineModule,
    MongooseModule.forFeature([
      { name: CvScore.name, schema: CvScoreSchema },
      { name: 'Application', schema: ApplicationSchema },
      { name: Settings.name, schema: SettingsSchema },
    ]),
  ],
  providers: [CvScoringService, CvDocumentParser],
  controllers: [CvScoringController],
  exports: [CvScoringService],
})
export class CvScoringModule {}
