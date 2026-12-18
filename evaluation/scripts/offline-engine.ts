import { AiEngineService } from "../../backend/src/ai-engine/ai-engine.service";
import { Bm25Service } from "../../backend/src/ai-engine/algorithms/bm25.service";
import { ExpertSystemService } from "../../backend/src/ai-engine/algorithms/expert-system.service";
import { HuggingFaceService } from "../../backend/src/ai-engine/algorithms/huggingface.service";
import { KnnService } from "../../backend/src/ai-engine/algorithms/knn.service";
import { NaiveBayesService } from "../../backend/src/ai-engine/algorithms/naive-bayes.service";
import { TfIdfService } from "../../backend/src/ai-engine/algorithms/tfidf.service";

export function offlineEngine() {
  return new AiEngineService(
    new TfIdfService(),
    new NaiveBayesService(),
    new KnnService(),
    new Bm25Service(),
    new ExpertSystemService(),
    new HuggingFaceService(),
  );
}
