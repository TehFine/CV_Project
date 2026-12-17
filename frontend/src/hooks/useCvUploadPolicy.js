import { useEffect, useState } from 'react'
import api from '@/services/api'
import { defaultCvPolicy, cvFileError } from '@/lib/cvUpload'

export default function useCvUploadPolicy(file, active = true) {
  const [policy, setPolicy] = useState(defaultCvPolicy)

  useEffect(() => {
    if (!active || import.meta.env.VITE_USE_MOCK === 'true') return
    const controller = new AbortController()
    api
      .get('/cv-scoring/upload-policy', { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setPolicy(data)
      })
      // The server still validates each file if the settings request fails.
      .catch(() => {})
    return () => controller.abort()
  }, [active])

  return {
    ...policy,
    accept: policy.supportedFormats.map((ext) => '.' + ext).join(','),
    hint: policy.supportedFormats.length
      ? policy.supportedFormats.join(', ').toUpperCase() +
        ' · Tối đa ' +
        policy.maxFileSizeMB +
        ' MB'
      : 'Hệ thống đang tạm ngưng nhận file CV.',
    fileError: cvFileError(file, policy),
    scoringError: policy.cvScoreEnabled ? '' : 'Tính năng chấm điểm CV đang tạm tắt.',
  }
}
