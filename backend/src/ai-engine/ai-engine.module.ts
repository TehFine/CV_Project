/**
 * ai-engine.module.ts
 * NestJS module đóng gói toàn bộ AI Engine local.
 * Import vào bất kỳ module nào cần dùng AiEngineService.
 */
import { Module } from '@nestjs/common';
import { AiEngineService } from './ai-engine.service';
import { TfIdfService } from './algorithms/tfidf.service';
import { NaiveBayesService } from './algorithms/naive-bayes.service';
import { KnnService } from './algorithms/knn.service';
import { Bm25Service } from './algorithms/bm25.service';
import { ExpertSystemService } from './algorithms/expert-system.service';

@Module({
  providers: [
    AiEngineService,
    TfIdfService,
    NaiveBayesService,
    KnnService,
    Bm25Service,
    ExpertSystemService,
  ],
  exports: [AiEngineService],
})
export class AiEngineModule {}
