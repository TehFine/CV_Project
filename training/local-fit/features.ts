import { readFileSync } from 'node:fs';
import { TfIdfService } from '../../backend/src/ai-engine/algorithms/tfidf.service';
import {
  compareDocuments,
  fitTokens,
  fitVocabulary,
  vectorize,
  type FitCorpus,
} from '../../backend/src/ai-engine/algorithms/local-fit-features';

type Input = {
  documents: string[];
  pairs: [number, number][];
  train: number[];
};

// No labels are sent to the extractor. Count each distinct training document once.
const { documents, pairs, train } = JSON.parse(
  readFileSync(0, 'utf8'),
) as Input;
const tf = new TfIdfService();
const tokens = documents.map((text) => fitTokens(text, tf));
const cvs = new Set(train.map((i) => pairs[i][0]));
const jobs = new Set(train.map((i) => pairs[i][1]));
const df = new Map<string, number>();
const jobTerms = new Set<string>();
for (const id of new Set([...cvs, ...jobs])) {
  for (const term of new Set(tokens[id].words)) {
    if (jobs.has(id)) jobTerms.add(term);
    df.set(term, (df.get(term) ?? 0) + 1);
  }
}
const corpus: FitCorpus = {
  documents: new Set([...cvs, ...jobs]).size,
  averageCvLength:
    [...cvs].reduce((total, id) => total + tokens[id].words.length, 0) /
    cvs.size,
  // Keep only repeated terms also present in a JD. Do not export CV-only vocabulary.
  terms: [...df]
    .filter(([word, count]) => count >= 3 && jobTerms.has(word))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
};
const vocabulary = fitVocabulary(corpus);
const docs = tokens.map((input) => vectorize(input, corpus, vocabulary));
const rows = pairs.map(([cv, jd]) => compareDocuments(docs[cv], docs[jd]));
process.stdout.write(
  JSON.stringify({
    corpus,
    columns: Object.keys(rows[0].values),
    dense: rows.map(({ values }) => Object.values(values)),
    documents: docs.map((doc) => doc.vector),
    overlap: rows.map((row) => row.overlap),
  }),
);
