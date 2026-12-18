/** Reproduce the PDF example in docs/co-che-cham-diem-cv.md without a database. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AiEngineService } from "../../backend/src/ai-engine/ai-engine.service";
import { Bm25Service } from "../../backend/src/ai-engine/algorithms/bm25.service";
import { ExpertSystemService } from "../../backend/src/ai-engine/algorithms/expert-system.service";
import { HuggingFaceService } from "../../backend/src/ai-engine/algorithms/huggingface.service";
import { KnnService } from "../../backend/src/ai-engine/algorithms/knn.service";
import { NaiveBayesService } from "../../backend/src/ai-engine/algorithms/naive-bayes.service";
import { TfIdfService } from "../../backend/src/ai-engine/algorithms/tfidf.service";
import { CvDocumentParser } from "../../backend/src/cv-scoring/services/cv-document-parser.service";
import { job } from "../fixtures/node-job";

async function main() {
  process.env.SCORING_VERSION = "v3";
  process.env.AI_SIDECAR_ENABLED = "false";
  const parser = new CvDocumentParser();
  const pdf = (name: string) =>
    readFileSync(join(__dirname, "../../backend/test/fixtures", name));
  const engine = new AiEngineService(
    new TfIdfService(),
    new NaiveBayesService(),
    new KnnService(),
    new Bm25Service(),
    new ExpertSystemService(),
    new HuggingFaceService(),
  );
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Không được gọi dịch vụ bên ngoài");
  };
  try {
    await assert.rejects(
      parser.parse(pdf("blank.pdf"), "blank.pdf"),
      /Không tìm thấy văn bản/,
    );
    const { text: cvText, mimeType } = await parser.parse(
      pdf("resume.pdf"),
      "resume.pdf",
    );
    assert.equal(mimeType, "application/pdf");
    const general = await engine.analyzeCV({ cvText });
    const title = await engine.analyzeCV({ cvText, jobTitle: job.jobTitle });
    const result = await engine.analyzeCV({ cvText, ...job });
    for (const item of [general, title, result]) {
      assert(item.isValidCv);
      assert.equal(item.scoringVersion, "v3");
      assert.equal(item.overall, 70);
      assert.equal(item.grade, "B");
      assert.equal(item.scoringMetadata?.semanticStatus, "skipped");
      assert.equal(item.scoringMetadata?.nerStatus, "skipped");
      assert.equal(item.confidence.huggingFace, null);
      assert.equal(item.scoringMetadata?.fit, undefined);
    }
    for (const item of [general, title]) {
      assert.equal(item.scoringMetadata?.hasJd, false);
      assert.equal(item.scoringMetadata?.localFit, undefined);
      assert.equal(
        item.employer_insight.hire_recommendation,
        "Chưa có mô tả công việc",
      );
    }
    const m = result.scoringMetadata;
    assert(m?.hasJd && m.localFit && m.categoryWeights);
    assert.equal(m.role, "backend");
    assert.equal(m.knnScore, null);
    assert.equal(m.categoryWeights.keywords, 0);
    assert.equal(result.level_assessment, "Senior");
    assert(
      Math.abs(m.roleScore - (38 * (3400 / 45) + 32 * 100 + 7 * 50) / 92) <
        1e-9,
    );
    const fit = m.localFit;
    assert.equal(fit.method, "XGBoost");
    assert.deepEqual([...fit.matchedSkills].sort(), ["nestjs", "nodejs"]);
    assert.deepEqual([...fit.missingSkills].sort(), ["api", "mongodb"]);
    assert.equal(fit.skillCoverage, 0.5);
    assert(Math.abs(fit.tfidf - 0.20924) < 0.000005);
    assert(Math.abs(fit.bm25 - 0.19016) < 0.000005);
    assert.equal(fit.score, 36);
    assert.equal(fit.label, "A");
    assert.equal(result.employer_insight.hire_recommendation, "Không phù hợp");
    assert.equal(calls, 0);
    console.log(
      JSON.stringify(
        {
          mimeType,
          pdfWithoutTextRejected: true,
          general: {
            overall: general.overall,
            hasJd: general.scoringMetadata?.hasJd,
          },
          titleOnly: {
            overall: title.overall,
            hasJd: title.scoringMetadata?.hasJd,
          },
          job: job.jobTitle,
          role: m.role,
          level: result.level_assessment,
          reason: result.level_assessment_reason,
          categoryWeights: m.categoryWeights,
          categories: Object.fromEntries(
            result.categories.map((c) => [c.key, c.score]),
          ),
          roleScore: m.roleScore,
          knnScore: m.knnScore,
          overall: result.overall,
          grade: result.grade,
          localFit: fit,
          review: result.review,
          fetchCalls: calls,
        },
        null,
        2,
      ),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
