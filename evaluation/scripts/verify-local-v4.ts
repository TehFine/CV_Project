/** PDF, bilingual skill rules and controlled examples. No database or network calls. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CvDocumentParser } from "../../backend/src/cv-scoring/services/cv-document-parser.service";
import { job } from "../fixtures/node-job";
import { fixtures } from "../fixtures/cvs";
import { offlineEngine } from "./offline-engine";

async function main() {
  const candidate = process.argv[2] === "v4.1" ? "v4.1" : "v4";
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("Không được gọi dịch vụ bên ngoài");
  };
  // All local versions must skip the sidecar even when enabled by mistake.
  process.env.AI_SIDECAR_ENABLED = "true";
  process.env.AI_FIT_ENABLED = "true";
  const engine = offlineEngine();
  type Input = Parameters<typeof engine.analyzeCV>[0];
  async function score(input: Input, version: "v3" | "v4" | "v4.1") {
    process.env.SCORING_VERSION = version;
    const result = await engine.analyzeCV(input);
    assert(result.isValidCv);
    assert.equal(result.scoringVersion, version);
    const meta = result.scoringMetadata!;
    assert.equal(meta.semanticStatus, "skipped");
    assert.equal(meta.nerStatus, "skipped");
    assert.equal(meta.fallbackUsed, false);
    assert.equal(meta.fit, undefined);
    assert.equal(result.confidence.huggingFace, null);
    assert.deepEqual(meta.weights, { base: 1, semantic: 0, skillMatch: 0 });
    return result;
  }
  try {
    const parser = new CvDocumentParser();
    const pdf = (file: string) =>
      readFileSync(join(__dirname, "../../backend/test/fixtures", file));
    await assert.rejects(
      parser.parse(pdf("blank.pdf"), "blank.pdf"),
      /Không tìm thấy văn bản/,
    );
    const { text: cvText, mimeType } = await parser.parse(
      pdf("resume.pdf"),
      "resume.pdf",
    );
    const general = await score({ cvText }, candidate);
    const title = await score({ cvText, jobTitle: job.jobTitle }, candidate);
    const result = await score({ cvText, ...job }, candidate);
    const prior = await score({ cvText, ...job }, "v3");
    for (const item of [general, title, result, prior]) {
      assert.equal(item.overall, 70);
      assert.equal(item.grade, "B");
      assert.deepEqual(item.categories, general.categories);
    }
    assert(
      !general.scoringMetadata?.localFit && !title.scoringMetadata?.localFit,
    );
    const fit = result.scoringMetadata!.localFit!;
    if (candidate === "v4") {
      assert.equal(fit.method, "Logistic Regression");
      assert.equal(fit.label, "A");
      assert.equal(fit.score, 19);
    } else {
      assert.equal(fit.method, "Logistic Regression + XGBoost");
      assert.equal(fit.contextWeight, 0);
      assert.equal(fit.label, "A");
      assert.equal(fit.score, 16);
      const original = await score({ cvText, ...job }, "v4");
      assert.deepEqual(
        fit.requirements,
        original.scoringMetadata!.localFit!.requirements,
      );
    }
    const { A, B, C } = fit.classWeights!;
    assert(Math.abs(A + B + C - 1) < 1e-12);
    assert.equal(fit.classWeights![fit.label], Math.max(A, B, C));
    assert.equal(fit.score, Math.round(50 * B + 100 * C));
    assert.equal(fit.skillCoverage, 0.5);
    assert.deepEqual(
      fit.requirements?.map((r) => [
        r.skill,
        r.priority,
        r.status,
        r.minimumMonths,
      ]),
      [
        ["nodejs", "required", "unknown", 24],
        ["mongodb", "required", "missing", null],
        ["nestjs", "preferred", "direct", null],
        ["api", "mentioned", "missing", null],
      ],
    );

    const cases = [
      ["Skills\nJava", "missing", null],
      ["Dự án\nXây dựng ứng dụng NestJS", "related", null],
      ["Kỹ năng\nNodeJS", "unknown", null],
      ["Kinh nghiệm\n01/2020 - 07/2021 Node.js", "short", 18],
      [
        "Work experience\n01/2020 - 07/2021 Node.js\n01/2021 - 05/2022 NodeJS",
        "met",
        28,
      ],
      ["Experience\n2020 - 2025 Used Node.js for 6 months", "short", 6],
    ] as const;
    let ruleCases = 0;
    for (const description of [
      "Yêu cầu tối thiểu 2 năm với Node.js",
      "At least 2 years of experience with Node.js",
    ]) {
      for (const [excerpt, status, months] of cases) {
        const check = await score(
          {
            cvText: [
              "Candidate\nDeveloper\ncv@example.invalid",
              excerpt,
              "Education\nUniversity of Technology",
              "Projects\nBuilt a service and reduced response time by 30%.",
            ].join("\n"),
            jobDescription: description,
          },
          candidate,
        );
        const evidence = check.scoringMetadata!.localFit!.requirements!;
        assert.equal(evidence.length, 1);
        assert.equal(evidence[0].status, status);
        assert.equal(evidence[0].months, months);
        assert.equal(evidence[0].minimumMonths, 24);
        ruleCases++;
      }
    }

    const scores = new Map<string, Record<string, number>>();
    for (const { id, input } of fixtures) {
      const a = await score(input, "v3");
      const b = await score(input, candidate);
      assert.equal(a.overall, b.overall);
      assert.deepEqual(a.categories, b.categories);
      scores.set(id, {
        v3: a.scoringMetadata!.localFit!.score,
        [candidate]: b.scoringMetadata!.localFit!.score,
      });
    }
    const profiles = fixtures
      .filter((f) => f.kind === "matched")
      .map(({ role }) => ({
        role,
        matched: scores.get(role + "-matched")!,
        missing: scores.get(role + "-missing")!,
        unrelated: scores.get(role + "-unrelated")!,
      }));
    const comparisons = (["v3", candidate] as const).map((version) => ({
      version,
      matchedAboveMissing: profiles.filter(
        (p) => p.matched[version] > p.missing[version],
      ).length,
      matchedAboveUnrelated: profiles.filter(
        (p) => p.matched[version] > p.unrelated[version],
      ).length,
    }));
    assert.equal(ruleCases, 12);
    assert.equal(scores.size, 40);
    assert.equal(calls, 0);
    console.log(
      JSON.stringify(
        {
          pdf: {
            mimeType,
            overall: result.overall,
            grade: result.grade,
            localFit: fit,
            review: result.review,
          },
          ruleCases,
          unchangedQuality: scores.size,
          comparisons,
          profiles,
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
