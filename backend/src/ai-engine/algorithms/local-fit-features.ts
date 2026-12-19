import { skills } from '../../cv-scoring/constants/knowledge-base';
import { TfIdfService } from './tfidf.service';

// The trainer and the NestJS scorer use this same tokenizer and feature order.
export interface FitCorpus {
  documents: number;
  averageCvLength: number;
  terms: [string, number][]; // term, number of distinct training documents
}

export function fitTokens(text: string, tfidf: TfIdfService) {
  // PDF extraction often joins a heading to the first word of the next line.
  const cleaned = text
    .normalize('NFC')
    .replace(/\S+@\S+|https?:\/\/\S+/gi, ' ')
    .replace(/[a-zA-Z]+/g, (word) =>
      skills.canonicalize(word)
        ? word
        : word
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'),
    );
  const words = tfidf
    .tokenize(cleaned.replace(/\bc\+\+/gi, 'cpp'))
    .filter(
      (word) =>
        /\p{L}/u.test(word) && !/[0-9]{3}|@/.test(word) && word.length <= 32,
    )
    .map((word) => skills.canonicalize(word) ?? word);
  return { words, skills: skills.extract(cleaned) };
}

export type FitTokens = ReturnType<typeof fitTokens>;
export type Sparse = [number, number][];

export function project(vector: Sparse, basis: number[][]) {
  const coordinates = basis.map((row) =>
    vector.reduce((n, [i, x]) => n + x * row[i], 0),
  );
  const norm = Math.hypot(...coordinates) || 1;
  return coordinates.map((x) => x / norm);
}

function unit(vector: Sparse) {
  const norm = Math.sqrt(
    vector.reduce((sum, [, value]) => sum + value ** 2, 0),
  );
  if (norm) for (const entry of vector) entry[1] /= norm;
  return vector;
}

export function fitVocabulary(corpus: FitCorpus) {
  return new Map(
    corpus.terms.map(([word, df], index) => [word, { index, df }]),
  );
}

export function vectorize(
  input: FitTokens,
  corpus: FitCorpus,
  vocabulary: ReturnType<typeof fitVocabulary>,
) {
  const counts = new Map<string, number>();
  for (const term of input.words) counts.set(term, (counts.get(term) ?? 0) + 1);
  const terms = new Map<
    string,
    { id: number; weight: number; query: number; saturation: number }
  >();
  let norm = 0;
  let queryMass = 0;
  const k = 1.5 * (0.25 + (0.75 * input.words.length) / corpus.averageCvLength);
  for (const [word, count] of counts) {
    const known = vocabulary.get(word);
    // Keep unseen terms in the similarity calculation, never add trainable columns at runtime.
    const df = known?.df ?? 1;
    const weight =
      (1 + Math.log(count)) * (1 + Math.log((1 + corpus.documents) / (1 + df)));
    const query = count * Math.log((1 + corpus.documents) / (df + 0.5));
    terms.set(word, {
      id: known?.index ?? -1,
      weight,
      query,
      saturation: count / (count + k),
    });
    norm += weight ** 2;
    queryMass += query;
  }
  const vector: Sparse = [];
  for (const term of terms.values()) {
    term.weight /= Math.sqrt(norm);
    if (term.id >= 0) vector.push([term.id, term.weight]);
  }
  return {
    terms,
    vector,
    queryMass,
    skills: input.skills,
    length: input.words.length,
  };
}

export type FitDocument = ReturnType<typeof vectorize>;

export function compareDocuments(cv: FitDocument, jd: FitDocument) {
  const overlap: Sparse = [];
  let cosine = 0;
  let bm25 = 0;
  let shared = 0;
  let matchedWeight = 0;
  let totalWeight = 0;
  for (const [word, demand] of jd.terms) {
    totalWeight += demand.weight;
    const term = cv.terms.get(word);
    if (!term) continue;
    shared++;
    matchedWeight += demand.weight;
    cosine += term.weight * demand.weight;
    // BM25 divided by (k1 + 1) times the total IDF mass of the query.
    bm25 += demand.query * term.saturation;
    if (term.id >= 0) overlap.push([term.id, term.weight * demand.weight]);
  }
  const matched: string[] = [],
    missing: string[] = [];
  for (const name of jd.skills)
    (cv.skills.has(name) ? matched : missing).push(name);
  const n = matched.length;
  const values = {
    tfidf: Math.min(1, cosine),
    bm25: bm25 / (jd.queryMass || 1),
    skillCoverage: n / (jd.skills.size || 1),
    jdCoverage: shared / (jd.terms.size || 1),
    cvCoverage: shared / (cv.terms.size || 1),
    weightedCoverage: matchedWeight / (totalWeight || 1),
    shared,
    cvLength: cv.length,
    jdLength: jd.length,
    cvTerms: cv.terms.size,
    jdTerms: jd.terms.size,
    matchedSkills: n,
    cvSkills: cv.skills.size,
    jdSkills: jd.skills.size,
    skillPrecision: n / (cv.skills.size || 1),
  };
  return { values, overlap: unit(overlap), matched, missing };
}
