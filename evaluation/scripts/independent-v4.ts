/** Lock and score a private human-labelled PDF test set. Prints aggregate metrics only. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { CvDocumentParser } from "../../backend/src/cv-scoring/services/cv-document-parser.service";
import { uploadPolicy } from "../../backend/src/cv-scoring/services/cv-upload-policy";
import { offlineEngine } from "./offline-engine";

type Entry = {
  pdf: string;
  transcript?: string;
  jd: string;
  cvLanguage: "vi" | "en";
  jdLanguage: "vi";
  label: "A" | "B" | "C";
};

type Outcome = { truth: number; predicted: number | null; language: string };
const hash = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
const key = (text: string) =>
  hash(text.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " "));
const root = join(__dirname, "../..");

function previousDocuments() {
  const source = readFileSync(
    join(root, "training/cv-feedback-vi/data/cv-jd/fit.jsonl"),
  );
  assert.equal(
    hash(source),
    "1b611c514e5df352fe997e02a61a51c806976310c3595824caf375b5a897a0f4",
    "Unexpected fit.jsonl version",
  );
  const previous = new Set<string>();
  for (const line of source.toString("utf8").trimEnd().split("\n")) {
    const { cv_text, jd_text } = JSON.parse(line);
    previous.add(key(cv_text));
    previous.add(key(jd_text));
  }
  return previous;
}

function summarize(outcomes: Outcome[]) {
  const matrix = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const rejected = [0, 0, 0];
  for (const { truth, predicted } of outcomes) {
    if (predicted === null) rejected[truth]++;
    else matrix[truth][predicted]++;
  }
  const truth = matrix.map((row) => row[0] + row[1] + row[2]);
  const n = truth.reduce((a, b) => a + b, 0);
  const tp = matrix.map((row, i) => row[i]);
  const correct = tp.reduce((a, b) => a + b, 0);
  const recall = tp.map((x, i) => (truth[i] ? x / truth[i] : null));
  const f1 = tp.map(
    (x, i) =>
      (2 * x) / (truth[i] + matrix[0][i] + matrix[1][i] + matrix[2][i] || 1),
  );
  return {
    n: outcomes.length,
    accepted: n,
    rejected_ABC: rejected,
    correct,
    accuracy_accepted: n ? correct / n : null,
    correct_over_all: outcomes.length ? correct / outcomes.length : null,
    macro_f1_accepted: truth.every((v) => v > 0)
      ? (f1[0] + f1[1] + f1[2]) / 3
      : null,
    recall_accepted: recall,
    matrix_ABC: matrix,
  };
}

async function main() {
  const [mode, directory] = process.argv.slice(2);
  assert(
    directory && (mode === "freeze" || mode === "evaluate"),
    "Use freeze or evaluate with the dataset directory",
  );
  const dir = realpathSync(directory);
  const file = (path: string) => {
    assert(
      typeof path === "string" && path && !isAbsolute(path),
      "Expected a relative path",
    );
    const target = realpathSync(join(dir, path));
    assert(target.startsWith(dir + sep), "File outside test directory");
    return readFileSync(target);
  };
  const raw = file("pairs.json");
  const manifest = JSON.parse(raw.toString("utf8")) as {
    annotation: "human" | "fixture";
    pairs: Entry[];
  };
  assert(["human", "fixture"].includes(manifest.annotation));
  assert(Array.isArray(manifest.pairs) && manifest.pairs.length);
  const digest = createHash("sha256").update(hash(raw));
  const previous = previousDocuments();
  const parser = new CvDocumentParser();
  const seen = new Set<string>();
  const inputs: {
    entry: Entry;
    text: string | null;
    reference?: string;
    description: string;
  }[] = [];
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("Network calls are forbidden");
  };
  for (const [i, entry] of manifest.pairs.entries()) {
    assert(
      ["vi", "en"].includes(entry.cvLanguage) && entry.jdLanguage === "vi",
    );
    assert(["A", "B", "C"].includes(entry.label));
    assert(entry.pdf.toLowerCase().endsWith(".pdf"));
    const pdf = file(entry.pdf);
    const description = file(entry.jd).toString("utf8");
    const reference = entry.transcript
      ? file(entry.transcript).toString("utf8")
      : undefined;
    assert(
      description.trim() && (reference === undefined || reference.trim()),
      "Empty input text",
    );
    digest
      .update(hash(pdf))
      .update(hash(description))
      .update(hash(reference ?? ""));
    let text: string | null = null;
    if (pdf.length <= uploadPolicy().maxFileSizeMB * 1024 * 1024) {
      try {
        text = (await parser.parse(pdf, "resume.pdf")).text;
      } catch (error) {
        if ((error as { status?: number }).status !== 400) throw error;
      }
    }
    // Keep unreadable PDFs in the denominator. A manual transcript allows
    // overlap checking and a separate measurement of the classification stage.
    assert(
      text || reference,
      `Row ${i + 1} needs a transcript for the unreadable PDF`,
    );
    const jd = key(description);
    const texts = [text, reference].filter((v): v is string => !!v);
    assert(
      !previous.has(jd) && texts.every((t) => !previous.has(key(t))),
      `Row ${i + 1} overlaps fit.jsonl`,
    );
    for (const id of new Set([hash(pdf), ...texts.map(key)])) {
      assert(!seen.has(id + jd), `Duplicate pair at row ${i + 1}`);
      seen.add(id + jd);
    }
    inputs.push({ entry, text, reference, description });
  }
  const fingerprint = digest.digest("hex");
  const header = {
    annotation: manifest.annotation,
    pairs: inputs.length,
    fingerprint,
    unreadable_or_oversize: inputs.filter((s) => !s.text).length,
  };
  if (mode === "freeze") {
    writeFileSync(join(dir, "locked.sha256"), fingerprint + "\n", {
      flag: "wx",
    });
    console.log(JSON.stringify(header, null, 2));
    return;
  }
  assert.equal(
    file("locked.sha256").toString("utf8").trim(),
    fingerprint,
    "Test set changed after locking",
  );
  const engine = offlineEngine();
  const results: Record<string, unknown> = {};
  process.env.AI_SIDECAR_ENABLED = "false";
  process.env.AI_FIT_ENABLED = "false";
  for (const version of ["v3", "v4"]) {
    process.env.SCORING_VERSION = version;
    for (const field of ["text", "reference"] as const) {
      const outcomes: Outcome[] = [];
      for (const input of inputs) {
        const cvText = input[field];
        if (cvText === undefined) continue;
        const r = cvText
          ? await engine.analyzeCV({
              cvText,
              jobDescription: input.description,
            })
          : null;
        const label = r?.scoringMetadata?.localFit?.label;
        outcomes.push({
          truth: "ABC".indexOf(input.entry.label),
          predicted: label ? "ABC".indexOf(label) : null,
          language: input.entry.cvLanguage,
        });
      }
      results[version + "_" + (field === "text" ? "pdf" : "transcript")] = {
        all: summarize(outcomes),
        vi: summarize(outcomes.filter((r) => r.language === "vi")),
        en: summarize(outcomes.filter((r) => r.language === "en")),
      };
    }
  }
  assert.equal(calls, 0);
  console.log(
    JSON.stringify({ ...header, fetch_calls: calls, results }, null, 2),
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
