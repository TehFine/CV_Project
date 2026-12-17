import { isScore } from './scoring-calculator';

export const gradeBands = [
  { min: 80, grade: 'A', label: 'Tốt', range: '80-100' },
  { min: 65, grade: 'B', label: 'Khá', range: '65-79' },
  { min: 50, grade: 'C', label: 'Trung bình', range: '50-64' },
  { min: 0, grade: 'D', label: 'Yếu', range: '<50' },
] as const;

export function gradeFromScore(score: number) {
  const { grade, label } =
    gradeBands.find((band) => score >= band.min) ?? gradeBands[3];
  return { grade, label };
}

/** Older employer responses used 1–10. A recorded overall always takes precedence. */
export function overallOf(record: {
  overall?: number;
  analysis?: { overall?: number };
  score?: number;
}) {
  if (isScore(record.overall)) return record.overall;
  if (isScore(record.analysis?.overall)) return record.analysis.overall;
  const raw = record.score;
  if (!isScore(raw)) return null;
  return raw <= 10 ? raw * 10 : raw;
}

/** Old analyses can have either an array of criteria or a name-to-score map. */
export function categoryBreakdown(record: {
  analysis?: { categories?: unknown };
  categories?: unknown;
}) {
  const source = record.analysis?.categories ?? record.categories;
  const breakdown: Record<string, number> = {};
  const add = (key: unknown, value: unknown) => {
    if (typeof key !== 'string' || !isScore(value)) return;
    const field = key === 'skills_match' ? 'skills' : key;
    if (
      ['skills', 'experience', 'education', 'format', 'keywords'].includes(
        field,
      )
    ) {
      breakdown[field] = value;
    }
  };
  if (Array.isArray(source)) {
    for (const row of source as { key?: unknown; score?: unknown }[])
      add(row?.key, row?.score);
  } else if (source && typeof source === 'object') {
    for (const [key, value] of Object.entries(source)) add(key, value);
  }
  return breakdown;
}
