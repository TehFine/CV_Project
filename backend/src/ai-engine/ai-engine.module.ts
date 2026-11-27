/**
 * ai-engine.module.ts
 * NestJS module đóng gói toàn bộ AI Engine local.
 * Import vào bất kỳ module nào cần dùng AiEngineService.
 *
 * Pipeline thuật toán:
 *   1. Naive Bayes   → isValidCv check
 *   2. KNN           → role detection
 *   3. TF-IDF        → cv-jd similarity
 *   4. BM25          → keyword/ATS coverage
 *   5. Expert System → level, project quality, review
 *   6. HuggingFace   → semantic similarity + NER skill extraction (optional sidecar)
 */
import { Module } from '@nestjs/common';
import { AiEngineService } from './ai-engine.service';
import { TfIdfService } from './algorithms/tfidf.service';
import { NaiveBayesService } from './algorithms/naive-bayes.service';
import { KnnService } from './algorithms/knn.service';
import { Bm25Service } from './algorithms/bm25.service';
import { ExpertSystemService } from './algorithms/expert-system.service';
import { HuggingFaceService } from './algorithms/huggingface.service';

@Module({
  providers: [
    AiEngineService,
    TfIdfService,
    NaiveBayesService,
    KnnService,
    Bm25Service,
    ExpertSystemService,
    HuggingFaceService,
  ],
  exports: [AiEngineService, HuggingFaceService],
})
export class AiEngineModule {}
