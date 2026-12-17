import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtures } from "../fixtures/cvs";
import baseline from "../fixtures/baseline.json";
import { AiEngineService } from "../../backend/src/ai-engine/ai-engine.service";
import { TfIdfService } from "../../backend/src/ai-engine/algorithms/tfidf.service";
import { NaiveBayesService } from "../../backend/src/ai-engine/algorithms/naive-bayes.service";
import { KnnService } from "../../backend/src/ai-engine/algorithms/knn.service";
import { Bm25Service } from "../../backend/src/ai-engine/algorithms/bm25.service";
import { ExpertSystemService } from "../../backend/src/ai-engine/algorithms/expert-system.service";
import { HuggingFaceService } from "../../backend/src/ai-engine/algorithms/huggingface.service";
import { skills } from "../../backend/src/cv-scoring/constants/knowledge-base";

type Row = {
  id: string;
  score: number;
  role: string;
  ms: number;
  fallback: boolean;
  skills?: string[];
};
const round = (x: number) => Math.round(x * 100) / 100;
const canonical = (term: string) => skills.canonicalize(term) ?? term;
const vocabulary = new Set(fixtures.flatMap((f) => f.expected.map(canonical)));
const knn = new KnnService();

async function run(mode: "local" | "semantic" | "full") {
  const hf = new HuggingFaceService();
  const infer = hf.analyze.bind(hf);
  hf.analyze = (cv, jd, role, required) =>
    mode === "local"
      ? Promise.resolve(null)
      : infer(cv, jd, role, required, mode === "full");
  const engine = new AiEngineService(
    new TfIdfService(),
    new NaiveBayesService(),
    knn,
    new Bm25Service(),
    new ExpertSystemService(),
    hf,
  );
  const results: Row[] = [];
  for (const f of fixtures) {
    const start = performance.now();
    const r = await engine.analyzeCV(f.input);
    if (!r.isValidCv || !r.scoringMetadata)
      throw new Error("Invalid fixture " + f.id);
    results.push({
      id: f.id,
      score: r.overall,
      role: r.scoringMetadata.role,
      ms: round(performance.now() - start),
      fallback: r.scoringMetadata.fallbackUsed,
      skills:
        mode === "full" ? r.confidence.huggingFace?.extractedSkills : undefined,
    });
  }
  return results;
}

function summarize(rows: Row[]) {
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const pairs = fixtures
    .filter((f) => f.kind === "matched")
    .map((f) => {
      const score = (kind: string) =>
        rows.find((r) => r.id === f.role + "-" + kind)!.score;
      return {
        role: f.role,
        matched: score("matched"),
        unrelated: score("unrelated"),
        missing: score("missing"),
        long: score("long"),
      };
    });
  let matched = 0,
    actual = 0,
    expected = 0;
  for (const row of rows) {
    if (!row.skills) continue;
    const labels = new Set(
      fixtures.find((f) => f.id === row.id)!.expected.map(canonical),
    );
    const found = new Set(
      row.skills.map(canonical).filter((s) => vocabulary.has(s)),
    );
    matched += [...found].filter((s) => labels.has(s)).length;
    actual += found.size;
    expected += labels.size;
  }
  return {
    targetRolePct:
      (100 *
        rows.filter((r) => r.role === fixtures.find((f) => r.id === f.id)!.role)
          .length) /
      rows.length,
    pairPct:
      (100 * pairs.filter((p) => p.matched > p.unrelated).length) /
      pairs.length,
    missingPct:
      (100 * pairs.filter((p) => p.matched > p.missing).length) / pairs.length,
    meanMs: round(times.reduce((a, b) => a + b, 0) / times.length),
    p95Ms: times[Math.ceil(0.95 * times.length) - 1],
    fallbackPct: (100 * rows.filter((r) => r.fallback).length) / rows.length,
    precision: actual ? round(matched / actual) : null,
    recall: expected ? round(matched / expected) : null,
    f1: expected ? round((2 * matched) / (expected + actual)) : null,
    pairs,
  };
}

async function main() {
  process.env.SCORING_VERSION = "v2";
  // This benchmark measures the numeric score, independently of A/B/C fit.
  process.env.AI_FIT_ENABLED = "false";
  const runs: Record<string, Row[]> = {
    ...baseline,
    local: await run("local"),
  };
  const offline = process.argv.includes("--local");
  if (!offline) {
    const health = await new HuggingFaceService().checkHealth();
    if (health?.status !== "ok" || !health.version.startsWith("2."))
      throw Error("Start v2 sidecar with both models or use --local");
    runs.semantic = await run("semantic");
    runs.full = await run("full");
  }
  for (const [name, rows] of Object.entries(runs)) {
    const ids = new Set(rows.map((row) => row.id));
    if (rows.length !== fixtures.length || fixtures.some((f) => !ids.has(f.id)))
      throw Error("Wrong fixtures for " + name);
    if (
      rows.some(
        (r) => !Number.isInteger(r.score) || r.score < 0 || r.score > 100,
      )
    )
      throw Error("Invalid score for " + name);
  }
  const byCV = fixtures.filter(
    (f) => knn.detectPrimaryRole(f.input.cvText) === f.cvRole,
  ).length;
  const results = Object.entries(runs).map(([mode, rows]) => ({
    mode,
    ...summarize(rows),
  }));
  const report =
    [
      "# Đánh giá NexCV trên 40 CV giả lập",
      "",
      "Nhận diện nghề từ CV khi không có JD đạt " +
        byCV +
        "/40. Cột nghề theo JD đo việc chọn đúng bộ tiêu chí khi đã biết chức danh.",
      "",
      "| Cấu hình | Nghề theo JD (%) | Đúng nghề > trái nghề (%) | Đủ > thiếu kỹ năng (%) | TB (ms) | P95 (ms) | Dự phòng (%) | Precision | Recall | F1 |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
      ...results.map(
        ({ pairs, ...summary }) =>
          "| " +
          Object.values(summary)
            .map((v) => v ?? "—")
            .join(" | ") +
          " |",
      ),
      "",
      "Hai hàng oldLocal và oldFull được đo trước khi sửa. Ở chế độ local, tắt sidecar có chủ đích. Precision, recall và F1 đo nhận diện kỹ năng trong tập từ vựng có nhãn, bao gồm cả đối chiếu từ khóa. Mỗi nghề có một cặp so sánh. Thời gian đo cho một lượt, chưa gồm đọc file và lưu MongoDB.",
      "",
      "## Điểm theo nhóm mẫu",
      "",
      "| Mẫu | " + Object.keys(runs).join(" | ") + " |",
      "|---|" +
        Object.keys(runs)
          .map(() => "---:|")
          .join(""),
      ...fixtures.map(
        (f) =>
          "| " +
          f.id +
          " | " +
          Object.values(runs)
            .map((rows) => rows.find((row) => row.id === f.id)!.score)
            .join(" | ") +
          " |",
      ),
    ].join("\n") + "\n";
  const dir = join(__dirname, "../reports");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, offline ? "local" : "benchmark");
  writeFileSync(
    file + ".json",
    JSON.stringify({ byCV, results, runs }, null, 2) + "\n",
  );
  writeFileSync(file + ".md", report);
  console.log(report.split("##")[0]);
  for (const result of results) {
    if (result.mode.startsWith("old")) continue;
    const old = results.find(
      (r) => r.mode === (result.mode === "local" ? "oldLocal" : "oldFull"),
    )!;
    if (
      result.targetRolePct < old.targetRolePct ||
      result.pairPct < old.pairPct ||
      result.missingPct < old.missingPct
    ) {
      console.error("Chất lượng xếp hạng giảm trong cấu hình " + result.mode);
      process.exitCode = 1;
    }
    if (result.mode !== "local" && result.fallbackPct > 0) {
      console.error("Thiếu kết quả model trong cấu hình " + result.mode);
      process.exitCode = 1;
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
