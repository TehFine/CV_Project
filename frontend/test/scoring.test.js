import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  gradeFor,
  overallScore,
  radarData,
  scoreCategories,
  scoreColor,
} from '../src/lib/scoring.js'

test('prefers the overall score, even for zero and small values', () => {
  assert.equal(overallScore({ overall: 0, score: 4 }), 0)
  assert.equal(overallScore({ analysis: { overall: 6 }, score: 4 }), 6)
  assert.equal(overallScore({ overall_score: 75, score: 8 }), 75)
  assert.equal(overallScore({ score: 8 }), 80)
  assert.equal(overallScore({ score: 57 }), 57)
  for (const score of [NaN, 105, -1, '50', null, undefined]) {
    assert.equal(overallScore({ score }), null)
  }
})

test('uses the same thresholds as NestJS and retains a stored grade', () => {
  for (const [overall, grade] of [
    [0, 'D'],
    [49, 'D'],
    [50, 'C'],
    [64, 'C'],
    [65, 'B'],
    [79, 'B'],
    [80, 'A'],
    [100, 'A'],
  ]) {
    assert.equal(gradeFor({ overall }).grade, grade)
  }
  assert.equal(gradeFor({ overall: 82, analysis: { grade: 'B' } }).grade, 'B')
  assert.equal(gradeFor({}).grade, null)
  assert.equal(scoreColor(80), '#10B981')
  assert.notEqual(scoreColor(null), scoreColor(0))
})

test('omits unavailable criteria from both historical and new charts', () => {
  assert.deepEqual(scoreCategories({}), [])
  assert.deepEqual(radarData({ categories: { skills: 80, keywords: null, format: 0 } }), [
    { subject: 'Kỹ năng', A: 80 },
    { subject: 'Trình bày', A: 0 },
  ])
  assert.deepEqual(
    radarData({ analysis: { categories: [{ key: 'experience', score: 71.3 }, null] } }),
    [{ subject: 'Kinh nghiệm', A: 71.3 }],
  )
})
