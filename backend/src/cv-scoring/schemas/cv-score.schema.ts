import type {
  AiEngineResult,
  AiEngineCategory,
} from '../../ai-engine/ai-engine.service';
import type { ScoringMetadata } from '../../ai-engine/scoring/scoring.types';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';

export type CvScoreDocument = CvScore & Document;

@Schema({ timestamps: true })
export class CvScore {
  declare readonly createdAt: Date;
  declare readonly updatedAt: Date;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: false })
  userId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Job', required: false })
  jobId: Types.ObjectId;

  @Prop({ required: false })
  cvUrl?: string;

  @Prop({ required: false })
  score?: number;

  @Prop({ type: Object, required: false })
  analysis?: Partial<AiEngineResult> & {
    id?: string;
    fileName?: string;
    scoredAt?: string;
    feedback?: string;
  };

  @Prop({
    required: false,
    enum: ['candidate_self_score', 'employer_match', 'general_analysis'],
  })
  type?: string;

  @Prop({ type: Buffer, required: false })
  pdfBuffer?: Buffer;

  @Prop()
  scoringVersion?: string;

  @Prop()
  cvHash?: string;

  @Prop()
  jobHash?: string;

  @Prop({ type: Object })
  scoringMetadata?: ScoringMetadata;

  @Prop()
  mimeType?: string;

  // Additional fields for compatibility
  @Prop({ required: false })
  fileName?: string;

  @Prop({ required: false })
  targetPosition?: string;

  @Prop({ required: false })
  overall?: number;

  @Prop({ required: false })
  grade?: string;

  @Prop({ required: false })
  gradeLabel?: string;

  @Prop({ required: false })
  level_assessment?: string;

  @Prop({ required: false })
  extracted_experience_years?: number;

  @Prop({ required: false })
  project_quality?: string;

  @Prop({ type: [String], default: [] })
  recommended_roles?: string[];

  @Prop({ type: Object, default: { advanced: [], familiar: [] } })
  skill_analysis?: {
    advanced: string[];
    familiar: string[];
  };

  @Prop({ type: Object, required: false })
  categories?: AiEngineCategory[];

  @Prop({ type: [String], default: [] })
  strengths?: string[];

  @Prop({ type: [String], default: [] })
  improvements?: string[];
}

export const CvScoreSchema = SchemaFactory.createForClass(CvScore);

CvScoreSchema.index({
  userId: 1,
  jobId: 1,
  type: 1,
  scoringVersion: 1,
  cvHash: 1,
  jobHash: 1,
  createdAt: -1,
});
