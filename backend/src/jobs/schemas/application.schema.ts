import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';

export type ApplicationDocument = Application & Document;

@Schema({ timestamps: true })
export class Application {
  declare readonly createdAt: Date;
  declare readonly updatedAt: Date;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Job', required: true })
  jobId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  candidateId: Types.ObjectId;

  @Prop()
  coverLetter: string;

  @Prop()
  cvId: string; // ID of the CV used (if any)

  @Prop({
    default: 'pending',
    enum: ['pending', 'reviewing', 'interview', 'offered', 'rejected'],
  })
  status: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'CvScore' })
  aiScoreId: Types.ObjectId;

  @Prop()
  scoreFromUpload?: boolean;

  @Prop({ default: false })
  isArchivedByEmployer: boolean;

  @Prop()
  fileName?: string;

  @Prop({ type: Buffer, required: false })
  pdfBuffer?: Buffer;
}

export const ApplicationSchema = SchemaFactory.createForClass(Application);
