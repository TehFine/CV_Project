/** Compare the packaged scorer and the real validation API path without exporting text. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TfIdfService } from '../../backend/src/ai-engine/algorithms/tfidf.service';
import { classifyLocalFit } from '../../backend/src/ai-engine/algorithms/local-fit';
import { offlineEngine } from '../../evaluation/scripts/offline-engine';

async function main() {
  const { documents, pairs, asOf, validation } = JSON.parse(
    readFileSync(0, 'utf8'),
  ) as {
    documents: string[];
    pairs: [number, number][];
    asOf: string;
    validation: number[];
  };
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Offline evaluation only');
  };
  process.env.SCORING_VERSION = 'v4';
  process.env.AI_SIDECAR_ENABLED = 'false';
  const tfidf = new TfIdfService();
  const date = new Date(asOf + 'T12:00:00');
  const engine = offlineEngine();
  const rows: number[][] = [];
  const quality: number[][] = [];
  const check = new Set(validation);
  for (const [i, [cv, jd]] of pairs.entries()) {
    const cvText = documents[cv];
    const description = documents[jd];
    // Reproduce the training month even when a later audit runs in another year.
    const fit = classifyLocalFit(
      cvText,
      description,
      tfidf,
      { description },
      date,
    );
    assert(fit && fit.requirements && fit.score >= 0 && fit.score <= 100);
    rows.push(['ABC'.indexOf(fit.label), fit.score]);
    if (check.has(i)) {
      const result = await engine.analyzeCV({
        cvText,
        jobDescription: description,
      });
      quality.push([Number(result.isValidCv), result.overall]);
      if (!result.isValidCv) continue;
      const meta = result.scoringMetadata!;
      assert(meta.localFit?.requirements);
      assert.equal(meta.fit, undefined);
      assert.equal(meta.fallbackUsed, false);
      assert.equal(meta.semanticStatus, 'skipped');
      assert.equal(meta.nerStatus, 'skipped');
      const now = new Date();
      if (
        now.getFullYear() === date.getFullYear() &&
        now.getMonth() === date.getMonth()
      ) {
        assert.equal(meta.localFit.label, fit.label);
        assert.equal(meta.localFit.score, fit.score);
      }
    }
  }
  assert.equal(calls, 0);
  process.stdout.write(JSON.stringify({ rows, quality, calls }));
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
