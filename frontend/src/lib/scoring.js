const validScore = (value) => Number.isFinite(value) && value >= 0 && value <= 100

// Historical employer records may contain only a score on a 10-point scale.
export function overallScore(record) {
  const overall = [record?.overall, record?.analysis?.overall, record?.overall_score].find(
    validScore,
  )
  if (overall != null) return overall
  const score = record?.score
  if (!validScore(score)) return null
  return score <= 10 ? score * 10 : score
}

const grades = [
  { min: 80, grade: 'A', label: 'Tốt', color: '#10B981' },
  { min: 65, grade: 'B', label: 'Khá', color: '#3B82F6' },
  { min: 50, grade: 'C', label: 'Trung bình', color: '#F59E0B' },
  { min: 0, grade: 'D', label: 'Yếu', color: '#EF4444' },
]

export function gradeFor(record) {
  const stored = record?.grade || record?.analysis?.grade
  const score = overallScore(record)
  const band = stored
    ? grades.find((row) => row.grade === stored)
    : score == null
      ? null
      : grades.find((row) => score >= row.min)
  return {
    grade: stored || band?.grade || null,
    gradeLabel: record?.gradeLabel || record?.analysis?.gradeLabel || band?.label || '',
  }
}

export function scoreColor(score) {
  return validScore(score) ? grades.find((row) => score >= row.min).color : '#64748B'
}

export const categoryNames = {
  skills_match: 'Kỹ năng',
  skills: 'Kỹ năng',
  experience: 'Kinh nghiệm',
  education: 'Học vấn',
  format: 'Trình bày',
  keywords: 'Từ khóa',
}

export function scoreCategories(record) {
  const categories = record?.analysis?.categories ?? record?.categories
  if (Array.isArray(categories)) return categories.filter((c) => validScore(c?.score))
  return Object.entries(categories || {})
    .filter(([, value]) => validScore(value))
    .map(([key, score]) => ({
      key: key === 'skills' ? 'skills_match' : key,
      label: categoryNames[key] || key,
      score,
    }))
}

export function radarData(record) {
  return scoreCategories(record).map(({ key, label, score }) => ({
    subject: categoryNames[key] || label || key,
    A: score,
  }))
}
