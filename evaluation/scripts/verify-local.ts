/** Reproduce the examples in docs/he-thong-thong-minh.md with the real v2 scorer. */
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
import { getSamplesForRole } from "../../backend/src/cv-scoring/constants/cv-training-samples";
import {
  analyzeCVLocal,
  extractYearsOfExperience,
  skills,
} from "../../backend/src/cv-scoring/constants/knowledge-base";
import { CvDocumentParser } from "../../backend/src/cv-scoring/services/cv-document-parser.service";

const fixture = (ext: string) =>
  readFileSync(join(__dirname, "../../backend/test/fixtures/resume." + ext));
const job = {
  jobTitle: "Node.js Backend Developer",
  jobDescription:
    "Phát triển các API hệ thống cho nền tảng tuyển dụng sử dụng NestJS...",
  jobRequirements: [
    "Kinh nghiệm với Node.js ít nhất 2 năm",
    "Hiểu biết về MongoDB",
    "Ưu tiên biết NestJS",
  ],
  jobTags: ["Node.js", "NestJS", "MongoDB"],
};

async function main() {
  process.env.SCORING_VERSION = "v2";
  process.env.AI_SIDECAR_ENABLED = "false";
  // Leave the fit switch on to verify that disabling the sidecar is sufficient.
  process.env.AI_FIT_ENABLED = "true";
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Không được gọi dịch vụ bên ngoài");
  };
  try {
    const bayes = new NaiveBayesService();
    const tf = new TfIdfService();
    const bm = new Bm25Service();
    const engine = new AiEngineService(
      tf,
      bayes,
      new KnnService(),
      bm,
      new ExpertSystemService(),
      new HuggingFaceService(),
    );
    async function score(input: Parameters<AiEngineService["analyzeCV"]>[0]) {
      const r = await engine.analyzeCV(input);
      const m = r.scoringMetadata;
      assert(r.isValidCv && r.review && m && r.scoringVersion === "v2");
      assert.equal(m.fit, undefined);
      assert.equal(r.confidence.huggingFace, null);
      assert.deepEqual(m.weights, { base: 1, semantic: 0, skillMatch: 0 });
      assert.equal(r.overall, Math.round(m.baseScore));
      return { ...r, metadata: m };
    }

    const sample = fixture("txt").toString("utf8");
    assert(bayes.classify(sample).isValid);
    // Repeated tokens have the same contribution as a single occurrence.
    const neutral = "zzzz ".repeat(25);
    assert.equal(bayes.classify(neutral).confidence, 0.5);
    assert.deepEqual(
      bayes.classify(neutral + "experience"),
      bayes.classify(neutral + "experience ".repeat(5)),
    );
    assert(
      !bayes.classify(
        "invoice payment due total amount copyright journal ".repeat(3),
      ).isValid,
    );
    assert.deepEqual(
      [...skills.extract("Node.js nodejs Node JS node-js")],
      ["nodejs"],
    );
    assert.equal(
      extractYearsOfExperience(
        "Kinh nghiệm\n2020 - 2023\n2022 - 2025\nHọc vấn\n2014 - 2018",
      ),
      5,
    );
    for (const years of [2, 3, 4])
      for (const ms of [false, true])
        for (const sd of [false, true]) {
          const cvText = [
            "Backend Developer",
            "Kinh nghiệm làm việc",
            "Software Engineer " + (2025 - years) + " - 2025",
            "Dự án",
            "Built a REST API for order processing.",
            ms && "Developed microservices.",
            sd && "Contributed to system design.",
            "Học vấn",
            "Bachelor",
            "Kỹ năng",
            "TypeScript, Node.js, NestJS, PostgreSQL, Docker",
          ]
            .filter(Boolean)
            .join("\n");
          const r = await score({ cvText, ...job });
          assert.equal(
            r.level_assessment,
            years < 3 ? "Junior" : ms && sd ? "Senior" : "Middle",
          );
          console.log(
            years,
            ms,
            sd,
            r.level_assessment,
            r.level_assessment_reason,
          );
        }

    const parser = new CvDocumentParser();
    for (const ext of ["pdf", "docx"]) {
      const { text: cvText } = await parser.parse(
        fixture(ext),
        "resume." + ext,
      );
      const general = await score({ cvText });
      const brief = await score({
        cvText,
        jobTitle: job.jobTitle,
        jobDescription: job.jobDescription,
      });
      const full = await score({ cvText, ...job });
      const keywords = [...job.jobRequirements, ...job.jobTags];
      const kw = bm.computeKeywordCoverage(cvText, keywords);
      const sim = tf.computeCvJdScore(
        cvText,
        [job.jobTitle, job.jobDescription, ...keywords].join(" "),
      );
      const ats = full.categories.find((c) => c.key === "keywords")?.score;
      assert.deepEqual([kw.coverageScore, sim.score, ats], [59, 18, 42.6]);
      assert.equal(
        brief.categories.find((c) => c.key === "keywords")?.score,
        17,
      );
      assert.equal(full.grade, "B");
      assert.equal(full.metadata.knnScore, null);
      assert.equal(general.metadata.knnScore, null);
      assert.equal(general.metadata.categoryWeights?.keywords, 0);
      assert.deepEqual(
        [general.overall, brief.overall, full.overall],
        [70, 66, 68],
      );
      console.log(ext, {
        general: general.overall,
        brief: brief.overall,
        full: full.overall,
        cosine: sim.similarity,
        coverage: sim.coverage,
        tfidf: sim.score,
        keywordCoverage: kw.coverageScore,
        bm25: kw.bm25Score,
        ats,
        base: full.metadata.baseScore,
        categories: full.categories.map(({ key, score }) => [key, score]),
      });
    }

    for (const degree of ["Đại học Công nghệ", "Cử nhân"]) {
      const cvText = sample.replace("Đại học Công nghệ", degree);
      const education = analyzeCVLocal(cvText, "backend").breakdown.education;
      console.log({
        degree,
        score: education.score,
        maximum: education.maxScore,
      });
    }

    // Deliberately construct a high-overlap input to exercise the k-NN branch.
    const cvText =
      sample +
      "\n" +
      getSamplesForRole("backend")
        .flatMap((s) => s.keywords)
        .join(" ");
    const { metadata: m, overall } = await score({ cvText });
    const estimate = Math.round(
      ((80 * 9) / 52 + (70 * 7) / 51 + (58 * 5) / 52) /
        (9 / 52 + 7 / 51 + 5 / 52),
    );
    assert.equal(m.knnScore, estimate);
    assert(Math.abs(m.baseScore - (0.8 * m.roleScore + 0.2 * estimate)) < 1e-9);
    assert.equal(overall, 77);
    assert.equal((await score({ cvText, ...job })).metadata.knnScore, null);
    assert.equal(calls, 0);
    console.log({ estimate, role: m.roleScore, overall, fetchCalls: calls });
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
