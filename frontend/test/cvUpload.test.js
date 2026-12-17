import test from 'node:test'
import assert from 'node:assert/strict'
import { cvFileError, defaultCvPolicy } from '../src/lib/cvUpload.js'

test('uses the configured formats and treats the byte limit as inclusive', () => {
  const policy = { maxFileSizeMB: 2, supportedFormats: ['pdf'] }
  const file = { name: 'Đơn ứng tuyển.PDF', size: 2 * 1024 * 1024 }
  assert.equal(cvFileError(file, policy), '')
  assert.match(cvFileError({ ...file, size: file.size + 1 }, policy), /2 MB/)
  assert.match(cvFileError({ ...file, name: 'CV.doc' }, policy), /PDF/)
  assert.equal(cvFileError({ ...file, name: 'CV.doc' }, defaultCvPolicy), '')
  assert.match(cvFileError(file, { ...policy, supportedFormats: [] }), /tạm ngưng/)
  assert.equal(cvFileError(null, policy), '')
})
