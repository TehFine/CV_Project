/** Run the real v2 and v3 scorers offline. Emit no CV or JD contents. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AiEngineService } from '../../backend/src/ai-engine/ai-engine.service';
import { Bm25Service } from '../../backend/src/ai-engine/algorithms/bm25.service';
import { ExpertSystemService } from '../../backend/src/ai-engine/algorithms/expert-system.service';
import { HuggingFaceService } from '../../backend/src/ai-engine/algorithms/huggingface.service';
import { KnnService } from '../../backend/src/ai-engine/algorithms/knn.service';
import { NaiveBayesService } from '../../backend/src/ai-engine/algorithms/naive-bayes.service';
import { TfIdfService } from '../../backend/src/ai-engine/algorithms/tfidf.service';
import { classifyLocalFit } from '../../backend/src/ai-engine/algorithms/local-fit';
import { fixtures } from '../../evaluation/fixtures/cvs';

const recommendations = ['Không phù hợp', 'Cân nhắc', 'Nên mời phỏng vấn'];
async function main() {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error('Network calls are forbidden');
  };
  process.env.AI_SIDECAR_ENABLED = 'false';
  process.env.AI_FIT_ENABLED = 'false';
  const tfidf = new TfIdfService();
  const engine = new AiEngineService(
    tfidf,
    new NaiveBayesService(),
    new KnnService(),
    new Bm25Service(),
    new ExpertSystemService(),
    new HuggingFaceService(),
  );
  const quality = new Map<string, number>();
  const rows: number[][] = [];
  for (const line of readFileSync(process.argv[2], 'utf8')
    .trimEnd()
    .split('\n')) {
    const {
      cv_text: cvText,
      jd_text: jobDescription,
      split,
    } = JSON.parse(line);
    if (process.argv[3] && split !== process.argv[3]) continue;
    const input = { cvText, jobDescription };
    process.env.SCORING_VERSION = 'v2';
    const before = await engine.analyzeCV(input);
    process.env.SCORING_VERSION = 'v3';
    const after = await engine.analyzeCV(input);
    assert.equal(after.isValidCv, before.isValidCv);
    assert.equal(after.confidence.huggingFace, null);
    assert.equal(after.scoringMetadata?.fit, undefined);
    // Test the classifier even on rows blocked before the application can score.
    const fit = after.isValidCv
      ? after.scoringMetadata?.localFit
      : classifyLocalFit(cvText, jobDescription, tfidf);
    assert(fit && fit.score >= 0 && fit.score <= 100);
    const label = 'ABC'.indexOf(fit.label);
    if (after.isValidCv) {
      assert.equal(
        after.employer_insight.hire_recommendation,
        recommendations[label],
      );
      assert.equal(after.scoringMetadata?.fallbackUsed, false);
      if (!quality.has(cvText))
        quality.set(cvText, (await engine.analyzeCV({ cvText })).overall);
      assert.equal(after.overall, quality.get(cvText));
    }
    const baseline = recommendations.indexOf(
      before.employer_insight.hire_recommendation,
    );
    assert.equal(
      baseline,
      before.overall < 50 ? 0 : before.overall < 72 ? 1 : 2,
    );
    rows.push([
      baseline,
      Number(after.isValidCv),
      after.overall,
      fit.score,
      label,
    ]);
  }
  const scores = new Map<string, number>();
  for (const { id, input } of fixtures) {
    const fit = (await engine.analyzeCV(input)).scoringMetadata?.localFit;
    assert(fit);
    scores.set(id, fit.score);
  }
  const samplePairs = fixtures
    .filter((f) => f.kind === 'matched')
    .map(({ role }) => ({
      role,
      matched: scores.get(role + '-matched'),
      missing: scores.get(role + '-missing'),
      unrelated: scores.get(role + '-unrelated'),
    }));
  assert.equal(calls, 0);
  console.log(
    JSON.stringify({ rows, calls, uniqueValidCvs: quality.size, samplePairs }),
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
